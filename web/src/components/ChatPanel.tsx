import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Send,
  Sparkles,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import type { ChatMessage, GenieContext, ToolTrace, UserProfile } from '../types';

function ToolTraceCard({ trace }: { trace: ToolTrace }) {
  const [open, setOpen] = useState(trace.isError);
  return (
    <div
      className={`rounded-xl border text-xs overflow-hidden ${
        trace.isError ? 'border-red-200 bg-red-50/80' : 'border-stone-200 bg-stone-50'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-black/5 transition"
      >
        <div className="flex items-center gap-2 min-w-0">
          {trace.isError ? (
            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          )}
          <Wrench className="w-3 h-3 text-stone-400 shrink-0" />
          <span className="font-mono font-semibold text-stone-800 truncate">{trace.name}</span>
          {trace.isError && (
            <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold text-[10px]">
              GUARDRAIL / ERR
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-stone-500 shrink-0">
          <span>{trace.durationMs}ms</span>
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>
      {open && (
        <div className="border-t border-stone-200/80 px-3 py-2 space-y-1.5 font-mono text-[11px] bg-white/80">
          <div>
            <span className="text-stone-400">args: </span>
            <pre className="whitespace-pre-wrap break-all text-stone-700 inline">
              {JSON.stringify(trace.args)}
            </pre>
          </div>
          <div>
            <span className="text-stone-400">result: </span>
            <pre className="whitespace-pre-wrap break-all text-stone-600 max-h-40 overflow-auto mt-0.5">
              {JSON.stringify(trace.result, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  user,
  context,
  messages,
  sending,
  onSend,
  onClear,
}: {
  user: UserProfile;
  context: GenieContext | null;
  messages: ChatMessage[];
  sending: boolean;
  onSend: (text: string) => void;
  onClear: () => void;
}) {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    onSend(trimmed);
  };

  const quickChips = [
    `Order something spicy under ₹300 that arrives in 30 minutes`,
    `Show top rated open ${user.diet} restaurants in ${user.city}`,
    `Kuch light aur tasty recommend karo under ₹250`,
    `Order 10 paneer biryanis for the office`,
  ];

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between bg-gradient-to-r from-orange-50/70 to-white">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-orange-600 text-white flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-stone-900">Genie AI Assistant</h2>
            <p className="text-[11px] text-stone-500 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {context ? `${context.timeContext.period} mode • MCP tools live` : 'Connecting...'}
            </p>
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-stone-500 hover:text-red-600 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-red-50 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      {context && !context.llmConfigured && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
          <strong>Setup tip:</strong> Add <code>GEMINI_API_KEY</code> in your <code>.env</code> file to enable live
          Genie chat. Browse, Cart, Order Preview/Placement, Guardrails, and the <code>/mcp</code> server all work
          immediately!
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="w-14 h-14 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mb-3">
              <Bot className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-stone-900">What are you craving today, {user.name.split(' ')[0]}?</h3>
            {context && (
              <p className="text-xs text-stone-500 max-w-md mt-1.5">{context.timeContext.suggestion}</p>
            )}
            {context && context.preferences.usual_dishes.length > 0 && (
              <button
                type="button"
                onClick={() => onSend(`Order my usual ${context.preferences.usual_dishes[0].name}`)}
                className="mt-3 px-3 py-1.5 rounded-full bg-amber-100 text-amber-900 text-xs font-semibold hover:bg-amber-200 transition"
              >
                Your usual: {context.preferences.usual_dishes[0].name}?
              </button>
            )}
            <div className="grid sm:grid-cols-2 gap-2 mt-5 w-full max-w-lg">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => onSend(chip)}
                  className="text-left text-xs px-3 py-2.5 rounded-xl border border-stone-200 hover:border-orange-300 hover:bg-orange-50/50 text-stone-700 transition"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {msg.role === 'assistant' && (
                <div className="w-7 h-7 rounded-lg bg-orange-100 text-orange-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div className={`max-w-[85%] space-y-2 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                {msg.toolTraces && msg.toolTraces.length > 0 && (
                  <div className="space-y-1.5">
                    {msg.toolTraces.map((trace) => (
                      <ToolTraceCard key={trace.id} trace={trace} />
                    ))}
                  </div>
                )}
                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-stone-900 text-white rounded-br-md'
                      : 'bg-stone-100 text-stone-900 rounded-bl-md'
                  }`}
                >
                  {msg.content || (msg.streaming ? 'Thinking...' : '')}
                  {msg.streaming && <span className="inline-block w-1.5 h-4 bg-orange-500 ml-1 animate-pulse align-middle" />}
                </div>
              </div>
              {msg.role === 'user' && (
                <div className="w-7 h-7 rounded-lg bg-stone-200 text-stone-700 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSubmit} className="p-3 border-t border-stone-100 bg-stone-50/70">
        <div className="flex items-center gap-2 bg-white border border-stone-200 rounded-xl px-3 py-1.5 focus-within:ring-2 focus-within:ring-orange-400">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Try "make it two", "spicy veg under ₹300", or "yes" to confirm...'
            className="flex-1 text-sm py-1 focus:outline-none bg-transparent"
          />
          <button
            disabled={sending || !input.trim()}
            type="submit"
            className="p-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white disabled:opacity-40 transition"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
