import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { runGenieAgent, type ChatHistoryItem } from '../agent/genie.js';
import { getTimeOfDayContext } from '../agent/prompts.js';
import { CONFIG } from '../config.js';
import { requireAuth } from '../security/auth.js';
import { getPreferenceMemory } from '../services/commerce.js';

export function createGenieRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.get('/genie/context', auth, (req, res) => {
    const timeContext = getTimeOfDayContext();
    const preferences = getPreferenceMemory(db, req.user!);
    res.json({
      llmConfigured: Boolean(CONFIG.geminiApiKey && CONFIG.geminiApiKey !== 'your-gemini-api-key-here'),
      model: CONFIG.geminiModel,
      timeContext,
      preferences,
    });
  });

  router.get('/genie/history', auth, (req, res) => {
    const rows = db
      .prepare('SELECT id, role, content, tool_traces_json, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 60')
      .all(req.user!.id) as Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      tool_traces_json: string | null;
      created_at: string;
    }>;

    res.json({
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        toolTraces: r.tool_traces_json ? JSON.parse(r.tool_traces_json) : [],
        createdAt: r.created_at,
      })),
    });
  });

  router.delete('/genie/history', auth, (req, res) => {
    db.prepare('DELETE FROM chat_messages WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // Streaming SSE endpoint for Genie chat (G1: streaming replies + visible tool trace + live cart updates)
  router.post('/genie/chat', auth, async (req, res) => {
    const schema = z.object({
      message: z.string().min(1).max(2000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }

    const user = req.user!;
    const userMsg = parsed.data.message.trim();

    // Load recent conversation history for multi-turn edits
    const historyRows = db
      .prepare('SELECT role, content FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 12')
      .all(user.id) as unknown as ChatHistoryItem[];
    const history = historyRows.reverse();

    // Persist user message immediately
    db.prepare('INSERT INTO chat_messages (id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
      `msg_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      'user',
      userMsg,
      new Date().toISOString()
    );

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const result = await runGenieAgent({
        db,
        user,
        message: userMsg,
        history,
        onEvent: (ev) => {
          sendEvent(ev.type, ev);
        },
      });

      // Persist assistant response & tool traces
      db.prepare(
        'INSERT INTO chat_messages (id, user_id, role, content, tool_traces_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        `msg_${crypto.randomUUID().slice(0, 12)}`,
        user.id,
        'assistant',
        result.reply,
        JSON.stringify(result.toolTraces),
        new Date().toISOString()
      );
    } catch (err) {
      console.error('[genie] chat error:', err);
      sendEvent('error', {
        type: 'error',
        message: err instanceof Error ? err.message : 'Genie encountered an error.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}
