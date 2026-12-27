import { useEffect, useState } from 'react';
import {
  LogOut,
  MapPin,
  Settings,
  Sparkles,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken, streamGenieChat } from './api';
import { AuthModal } from './components/AuthModal';
import { BrowsePanel } from './components/BrowsePanel';
import { CartPanel } from './components/CartPanel';
import { ChatPanel } from './components/ChatPanel';
import { OrdersPanel } from './components/OrdersPanel';
import { ProfileModal } from './components/ProfileModal';
import type {
  CartSummary,
  ChatMessage,
  GenieContext,
  OrderSummary,
  ToolTrace,
  UserProfile,
} from './types';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<'chat' | 'browse'>('chat');
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [context, setContext] = useState<GenieContext | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  const loadWorkspace = async () => {
    const [cartRes, ordersRes, ctxRes, histRes] = await Promise.all([
      api.getCart(),
      api.getOrders(),
      api.getGenieContext(),
      api.getChatHistory(),
    ]);
    setCart(cartRes.cart);
    setOrders(ordersRes.orders);
    setContext(ctxRes);
    setMessages(histRes.messages);
  };

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then((res) => {
        setUser(res.user);
        return loadWorkspace();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // Subscribe to live order tracking SSE (G3)
  useEffect(() => {
    const token = getStoredToken();
    if (!user || !token) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('order_status', () => {
      void api.getOrders().then((r) => setOrders(r.orders));
    });
    return () => es.close();
  }, [user?.id]);

  const handleAuth = async (nextUser: UserProfile) => {
    setUser(nextUser);
    await loadWorkspace();
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
  };

  const handleSend = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      toolTraces: [],
      createdAt: new Date().toISOString(),
    };
    const botId = `a_${Date.now()}`;
    const botMsg: ChatMessage = {
      id: botId,
      role: 'assistant',
      content: '',
      toolTraces: [],
      createdAt: new Date().toISOString(),
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    setSending(true);

    try {
      await streamGenieChat(text, {
        onToken: (tok) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, content: m.content + tok } : m))
          );
        },
        onToolStart: () => {},
        onToolEnd: (trace: ToolTrace) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId ? { ...m, toolTraces: [...m.toolTraces, trace] } : m
            )
          );
        },
        onCart: (nextCart) => setCart(nextCart),
        onOrderPlaced: () => {
          void api.getOrders().then((r) => setOrders(r.orders));
          void api.getGenieContext().then(setContext);
        },
        onError: (msg) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, content: m.content || `Error: ${msg}` } : m))
          );
        },
      });
    } finally {
      setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m)));
      setSending(false);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return <AuthModal onAuth={handleAuth} />;
  }

  return (
    <div className="min-h-screen bg-[#faf8f5] flex flex-col">
      <header className="bg-white border-b border-stone-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shadow-sm">
              <UtensilsCrossed className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-stone-900">Twiggy Genie</h1>
              <p className="text-[11px] text-stone-500 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-orange-500" /> {user.city} •{' '}
                <span className="uppercase font-semibold text-emerald-700">{user.diet}</span>
                {user.allergens.length > 0 && (
                  <span className="text-red-600 font-medium"> • No {user.allergens.join(', ')}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex bg-stone-100 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setTab('chat')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                tab === 'chat' ? 'bg-white shadow text-orange-700' : 'text-stone-600'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> Genie Chat
            </button>
            <button
              type="button"
              onClick={() => setTab('browse')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                tab === 'browse' ? 'bg-white shadow text-orange-700' : 'text-stone-600'
              }`}
            >
              <Store className="w-3.5 h-3.5" /> Browse
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="p-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-stone-600"
              title="Edit safety profile"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-xl border border-stone-200 hover:bg-red-50 hover:text-red-600 text-stone-600"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 grid lg:grid-cols-12 gap-4 h-[calc(100vh-4rem)]">
        <section className="lg:col-span-8 min-h-[500px] lg:h-full">
          {tab === 'chat' ? (
            <ChatPanel
              user={user}
              context={context}
              messages={messages}
              sending={sending}
              onSend={handleSend}
              onClear={async () => {
                await api.clearChatHistory();
                setMessages([]);
              }}
            />
          ) : (
            <BrowsePanel user={user} onCartChange={setCart} />
          )}
        </section>

        <aside className="lg:col-span-4 flex flex-col gap-4 lg:h-full overflow-y-auto">
          <CartPanel
            cart={cart}
            onCartChange={setCart}
            onOrderPlaced={async () => {
              const [c, o, ctx] = await Promise.all([
                api.getCart(),
                api.getOrders(),
                api.getGenieContext(),
              ]);
              setCart(c.cart);
              setOrders(o.orders);
              setContext(ctx);
            }}
          />
          <OrdersPanel
            orders={orders}
            onOrderUpdated={async () => {
              const r = await api.getOrders();
              setOrders(r.orders);
            }}
          />
        </aside>
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={async (u) => {
            setUser(u);
            const [c, ctx] = await Promise.all([api.getCart(), api.getGenieContext()]);
            setCart(c.cart);
            setContext(ctx);
          }}
        />
      )}
    </div>
  );
}
