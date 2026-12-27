import React, { useState } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { UserProfile } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'dairy', 'egg', 'gluten', 'shellfish', 'soy', 'tree_nut'];

export function AuthModal({ onAuth }: { onAuth: (user: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.signup({ email, password, name, city, diet, allergens, budget });
      setStoredToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDemo = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.createGuestToken({
        city,
        diet,
        allergens,
        budget,
      });
      setStoredToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start demo');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-[#faf8f5] to-amber-50 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 bg-white rounded-3xl shadow-xl border border-orange-100 overflow-hidden">
        <div className="bg-gradient-to-br from-orange-600 to-amber-600 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur px-3 py-1.5 rounded-full text-sm font-medium mb-6">
              <Sparkles className="w-4 h-4" />
              India AI Open • Twiggy MCP + Genie
            </div>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-white text-orange-600 flex items-center justify-center shadow">
                <UtensilsCrossed className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-3xl font-extrabold tracking-tight">Twiggy Genie</h1>
                <p className="text-orange-100 text-sm">Safe, MCP-powered food ordering across 6 Indian cities</p>
              </div>
            </div>
            <p className="text-orange-50 text-sm leading-relaxed mt-6">
              Order naturally in English, Hinglish, or Tanglish. Every tool call runs through Twiggy&apos;s official
              Streamable HTTP MCP server with hard guardrails enforced in code.
            </p>
          </div>

          <div className="space-y-3 mt-8 text-sm">
            <div className="flex items-center gap-2.5 bg-white/10 rounded-xl px-3.5 py-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-200 shrink-0" />
              <span>Code-enforced allergen &amp; diet protection</span>
            </div>
            <div className="flex items-center gap-2.5 bg-white/10 rounded-xl px-3.5 py-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-200 shrink-0" />
              <span>Single-use confirmation ID &amp; &gt;₹2,000 double check</span>
            </div>
            <div className="flex items-center gap-2.5 bg-white/10 rounded-xl px-3.5 py-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-200 shrink-0" />
              <span>Prompt-injection defense on untrusted menu data</span>
            </div>
          </div>
        </div>

        <div className="p-8">
          <div className="flex bg-stone-100 rounded-xl p-1 mb-6">
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'signup' ? 'bg-white shadow text-stone-900' : 'text-stone-500'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'login' ? 'bg-white shadow text-stone-900' : 'text-stone-500'
              }`}
            >
              Log In
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="text-xs font-semibold text-stone-600">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-stone-600">Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-stone-600">Password</label>
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-stone-600">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-2 py-2 text-sm bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-stone-600">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-2 py-2 text-sm bg-white"
                    >
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-stone-600">Budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-stone-200 px-2.5 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-stone-600 block mb-1.5">Allergens to block</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          allergens.includes(a)
                            ? 'bg-red-50 border-red-300 text-red-700'
                            : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl p-2.5">{error}</div>}

            <button
              disabled={loading}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Twiggy Account'}
            </button>
          </form>

          <div className="relative my-4">
            <div className="border-t border-stone-200" />
            <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-white px-2 text-[11px] text-stone-400">
              OR
            </span>
          </div>

          <button
            disabled={loading}
            type="button"
            onClick={handleQuickDemo}
            className="w-full py-2.5 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-800 text-sm font-semibold transition"
          >
            Instant Demo Session ({city} • {diet})
          </button>
        </div>
      </div>
    </div>
  );
}
