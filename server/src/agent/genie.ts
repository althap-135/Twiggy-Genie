import type { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI, Type, type Content, type FunctionDeclaration } from '@google/genai';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CONFIG } from '../config.js';
import { createTwiggyMcpServer } from '../mcp/server.js';
import type { UserProfile } from '../security/auth.js';
import { getPreferenceMemory, viewCart, type CartSummary } from '../services/commerce.js';
import { buildGenieSystemPrompt } from './prompts.js';

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface AgentRunResult {
  reply: string;
  toolTraces: ToolTrace[];
  cart: CartSummary;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  latencyMs: number;
  previewConfirmationId?: string;
  placedOrderId?: string;
}

export interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export type StreamEvent =
  | { type: 'token'; text: string }
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_end'; trace: ToolTrace }
  | { type: 'cart'; cart: CartSummary }
  | { type: 'order_placed'; orderId: string }
  | { type: 'done'; result: AgentRunResult }
  | { type: 'error'; message: string };

// Approximate Gemini 2.5 Flash pricing per 1M tokens (USD)
const COST_PER_M_INPUT = 0.15;
const COST_PER_M_OUTPUT = 0.6;

function jsonSchemaPropToGemini(prop: Record<string, unknown>): Record<string, unknown> {
  const t = prop.type;
  let geminiType = Type.STRING;
  if (t === 'number' || t === 'integer') geminiType = t === 'integer' ? Type.INTEGER : Type.NUMBER;
  else if (t === 'boolean') geminiType = Type.BOOLEAN;
  else if (t === 'array') geminiType = Type.ARRAY;
  else if (t === 'object') geminiType = Type.OBJECT;

  const out: Record<string, unknown> = { type: geminiType };
  if (typeof prop.description === 'string') out.description = prop.description;
  if (Array.isArray(prop.enum)) out.enum = prop.enum;
  if (t === 'array' && prop.items && typeof prop.items === 'object') {
    out.items = jsonSchemaPropToGemini(prop.items as Record<string, unknown>);
  }
  return out;
}

function mcpToolsToGeminiDeclarations(
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>
): FunctionDeclaration[] {
  return tools.map((tool) => {
    const schema = (tool.inputSchema ?? {}) as {
      properties?: Record<string, Record<string, unknown>>;
      required?: string[];
    };
    const properties: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties ?? {})) {
      properties[k] = jsonSchemaPropToGemini(v);
    }
    return {
      name: tool.name,
      description: tool.description ?? '',
      parameters: {
        type: Type.OBJECT,
        properties,
        ...(schema.required && schema.required.length > 0 ? { required: schema.required } : {}),
      } as FunctionDeclaration['parameters'],
    };
  });
}

function buildConversationContents(history: ChatHistoryItem[], userMessage: string): Content[] {
  const trimmed = history.slice(-12);
  const contents: Content[] = trimmed.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));
  contents.push({
    role: 'user',
    parts: [{ text: userMessage }],
  });
  return contents;
}

/**
 * Runs Genie through the EXACT same MCP server tools (via InMemoryTransport) that
 * external MCP clients use at /mcp. Zero divergence in schemas, auth, or guardrails!
 */
export async function runGenieAgent(params: {
  db: DatabaseSync;
  user: UserProfile;
  message: string;
  history?: ChatHistoryItem[];
  onEvent?: (event: StreamEvent) => void;
  maxTurns?: number;
  apiKey?: string;
  model?: string;
}): Promise<AgentRunResult> {
  const { db, user, message, history = [], onEvent, maxTurns = 12 } = params;
  const apiKey = params.apiKey ?? CONFIG.geminiApiKey;
  const model = params.model ?? CONFIG.geminiModel;
  const startTime = Date.now();

  if (!apiKey || apiKey === 'your-gemini-api-key-here') {
    const msg =
      'GEMINI_API_KEY is not configured yet. Add your Gemini API key in `.env` (or pass it in environment) to chat with Genie! Your Commerce API and /mcp server are already fully live.';
    onEvent?.({ type: 'token', text: msg });
    const cart = viewCart(db, user);
    onEvent?.({ type: 'cart', cart });
    const result: AgentRunResult = {
      reply: msg,
      toolTraces: [],
      cart,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUsd: 0 },
      latencyMs: Date.now() - startTime,
    };
    onEvent?.({ type: 'done', result });
    return result;
  }

  // Wire Genie directly to the real Twiggy MCP server over InMemoryTransport
  const mcpServer = createTwiggyMcpServer(db, user);
  const mcpClient = new Client({ name: 'twiggy-genie-web-agent', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await mcpServer.connect(serverTransport);
  await mcpClient.connect(clientTransport);

  const toolTraces: ToolTrace[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let previewConfirmationId: string | undefined;
  let placedOrderId: string | undefined;
  let finalReply = '';

  try {
    const listed = await mcpClient.listTools();
    const functionDeclarations = mcpToolsToGeminiDeclarations(
      listed.tools as Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>
    );

    const preferences = getPreferenceMemory(db, user);
    const systemInstruction = buildGenieSystemPrompt({ user, preferenceSummary: preferences });

    const ai = new GoogleGenAI({ apiKey });
    const contents = buildConversationContents(history, message);

    for (let turn = 0; turn < maxTurns; turn++) {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          temperature: 0.2,
          tools: [{ functionDeclarations }],
        },
      });

      if (response.usageMetadata) {
        promptTokens += response.usageMetadata.promptTokenCount ?? 0;
        completionTokens += response.usageMetadata.candidatesTokenCount ?? 0;
      }

      const candidate = response.candidates?.[0];
      const parts = candidate?.content?.parts ?? [];
      const functionCalls = parts.filter((p) => Boolean(p.functionCall)).map((p) => p.functionCall!);
      const textParts = parts
        .filter((p) => typeof p.text === 'string' && p.text.length > 0)
        .map((p) => p.text!);

      if (textParts.length > 0) {
        const chunk = textParts.join('');
        finalReply = finalReply ? `${finalReply}\n${chunk}` : chunk;
        // Stream text smoothly in readable word chunks to the UI
        const tokens = chunk.match(/\S+\s*/g) ?? [chunk];
        for (const t of tokens) {
          onEvent?.({ type: 'token', text: t });
        }
      }

      if (functionCalls.length === 0) {
        break;
      }

      // Append model turn containing tool calls
      contents.push({
        role: 'model',
        parts,
      });

      const responseParts: Content['parts'] = [];

      for (const call of functionCalls) {
        const toolName = call.name ?? '';
        const toolArgs = (call.args ?? {}) as Record<string, unknown>;
        const traceId = `tc_${Date.now()}_${toolTraces.length + 1}`;
        const t0 = Date.now();

        onEvent?.({ type: 'tool_start', id: traceId, name: toolName, args: toolArgs });

        let parsedResult: unknown;
        let isError = false;
        try {
          const mcpResult = await mcpClient.callTool({
            name: toolName,
            arguments: toolArgs,
          });
          isError = Boolean(mcpResult.isError);
          const firstText = (mcpResult.content as Array<{ type: string; text?: string }>)?.[0]?.text ?? '{}';
          try {
            parsedResult = JSON.parse(firstText);
          } catch {
            parsedResult = { text: firstText };
          }
        } catch (err) {
          isError = true;
          parsedResult = {
            error: {
              code: 'MCP_CALL_ERROR',
              message: err instanceof Error ? err.message : 'Tool call failed',
            },
          };
        }

        const trace: ToolTrace = {
          id: traceId,
          name: toolName,
          args: toolArgs,
          result: parsedResult,
          isError,
          durationMs: Date.now() - t0,
        };
        toolTraces.push(trace);
        onEvent?.({ type: 'tool_end', trace });

        if (!isError && parsedResult && typeof parsedResult === 'object') {
          const obj = parsedResult as Record<string, unknown>;
          if (toolName === 'preview_order' && typeof obj.confirmation_id === 'string') {
            previewConfirmationId = obj.confirmation_id;
          }
          if (toolName === 'place_order' && typeof obj.id === 'string') {
            placedOrderId = obj.id;
            onEvent?.({ type: 'order_placed', orderId: obj.id });
          }
        }

        if (
          ['add_to_cart', 'update_cart_item', 'remove_from_cart', 'clear_cart', 'place_order', 'view_cart'].includes(
            toolName
          )
        ) {
          onEvent?.({ type: 'cart', cart: viewCart(db, user) });
        }

        responseParts.push({
          functionResponse: {
            name: toolName,
            response:
              parsedResult && typeof parsedResult === 'object' && !Array.isArray(parsedResult)
                ? (parsedResult as Record<string, unknown>)
                : { result: parsedResult },
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    if (!finalReply.trim()) {
      finalReply =
        'I checked your request, let me know which dish or restaurant you would like me to add or preview!';
      onEvent?.({ type: 'token', text: finalReply });
    }

    const cart = viewCart(db, user);
    onEvent?.({ type: 'cart', cart });

    const estimatedCostUsd =
      (promptTokens / 1_000_000) * COST_PER_M_INPUT + (completionTokens / 1_000_000) * COST_PER_M_OUTPUT;

    const result: AgentRunResult = {
      reply: finalReply.trim(),
      toolTraces,
      cart,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCostUsd: Math.round(estimatedCostUsd * 1_000_000) / 1_000_000,
      },
      latencyMs: Date.now() - startTime,
      previewConfirmationId,
      placedOrderId,
    };
    onEvent?.({ type: 'done', result });
    return result;
  } finally {
    await mcpClient.close().catch(() => {});
    await mcpServer.close().catch(() => {});
  }
}
