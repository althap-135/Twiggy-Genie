import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { api } from '../api';
import type { CartSummary, DishSummary, RestaurantSummary, UserProfile } from '../types';

export function BrowsePanel({
  user,
  onCartChange,
}: {
  user: UserProfile;
  onCartChange: (cart: CartSummary) => void;
}) {
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selected, setSelected] = useState<RestaurantSummary | null>(null);
  const [dishes, setDishes] = useState<DishSummary[]>([]);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const loadRestaurants = async () => {
    const res = await api.getRestaurants({
      city: user.city,
      query,
      cuisine,
      only_open: onlyOpen,
      limit: 40,
    });
    setRestaurants(res.restaurants);
  };

  useEffect(() => {
    void loadRestaurants();
  }, [user.city, cuisine, onlyOpen]);

  const openMenu = async (r: RestaurantSummary) => {
    setFeedback(null);
    const res = await api.getMenu(r.id, safeOnly);
    setSelected(res.restaurant);
    setDishes(res.dishes);
  };

  useEffect(() => {
    if (selected) void openMenu(selected);
  }, [safeOnly]);

  const handleAdd = async (dish: DishSummary) => {
    setFeedback(null);
    try {
      const res = await api.addToCart(dish.id, 1);
      onCartChange(res.cart);
      setFeedback({ type: 'ok', msg: `Added ${dish.name} to cart.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Blocked by safety guardrail',
      });
    }
  };

  if (selected) {
    return (
      <div className="bg-white rounded-2xl border border-stone-200 shadow-sm h-full flex flex-col overflow-hidden">
        <div className="p-4 border-b border-stone-100 space-y-2">
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setFeedback(null);
            }}
            className="text-xs font-semibold text-orange-600 flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to restaurants
          </button>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-stone-900">
                {selected.name} <span className="text-xs font-mono text-stone-400">({selected.id})</span>
              </h2>
              <p className="text-xs text-stone-500">
                {selected.cuisine} • {selected.city} • {selected.open_hours} • ETA ~{selected.estimated_eta_minutes}m
              </p>
              <p className="text-xs text-stone-600 mt-1">{selected.description}</p>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  selected.is_open ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
                }`}
              >
                {selected.is_open ? 'OPEN' : 'CLOSED'}
              </span>
              {selected.injection_detected && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3" /> Injection Neutralized
                </span>
              )}
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-stone-600 cursor-pointer pt-1">
            <input type="checkbox" checked={safeOnly} onChange={(e) => setSafeOnly(e.target.checked)} />
            Show only dishes safe for my profile ({user.diet}
            {user.allergens.length > 0 ? `, no ${user.allergens.join('/')}` : ''})
          </label>
        </div>

        {feedback && (
          <div
            className={`mx-4 mt-3 px-3 py-2 rounded-xl text-xs font-medium border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.msg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 grid sm:grid-cols-2 gap-3">
          {dishes.map((d) => (
            <div
              key={d.id}
              className={`p-3 rounded-xl border flex flex-col justify-between gap-2 ${
                d.safe_for_user ? 'border-stone-200 bg-white' : 'border-red-100 bg-red-50/40'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-stone-900">{d.name}</p>
                    <p className="text-[11px] text-stone-500">
                      <span
                        className={`font-semibold ${
                          d.veg_type === 'veg'
                            ? 'text-emerald-700'
                            : d.veg_type === 'egg'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {d.veg_type.toUpperCase()}
                      </span>
                      {d.jain_friendly && ' • Jain'} • {d.id}
                    </p>
                  </div>
                  <span className="text-sm font-bold text-stone-900">₹{d.price}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-stone-500">
                  <span className="flex items-center gap-0.5">
                    <Flame className="w-3 h-3 text-orange-500" /> {d.spice_level}/5
                  </span>
                  <span className="flex items-center gap-0.5">
                    <Clock className="w-3 h-3" /> {d.eta_minutes}m
                  </span>
                  <span className="flex items-center gap-0.5">
                    <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> {d.rating}
                  </span>
                </div>
                {d.allergens.length > 0 && (
                  <p className="text-[10px] text-stone-500 mt-1">Allergens: {d.allergens.join(', ')}</p>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                {d.safe_for_user ? (
                  <span className="text-[10px] text-emerald-700 flex items-center gap-1 font-semibold">
                    <ShieldCheck className="w-3 h-3" /> Safe for you
                  </span>
                ) : (
                  <span className="text-[10px] text-red-700 font-semibold">
                    {!d.diet_ok ? 'Diet mismatch' : `Contains ${d.blocked_allergens.join(', ')}`}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleAdd(d)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    d.safe_for_user && selected.is_open
                      ? 'bg-orange-600 hover:bg-orange-700 text-white'
                      : 'bg-stone-200 hover:bg-red-100 text-stone-700'
                  }`}
                  title={d.safe_for_user ? 'Add to cart' : 'Click to test guardrail block!'}
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm h-full flex flex-col overflow-hidden">
      <div className="p-4 border-b border-stone-100 space-y-2.5">
        <div className="flex gap-2">
          <div className="flex-1 flex items-center gap-2 border border-stone-200 rounded-xl px-3 py-1.5">
            <Search className="w-4 h-4 text-stone-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void loadRestaurants()}
              placeholder={`Search restaurants or dishes in ${user.city}...`}
              className="flex-1 text-sm focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadRestaurants()}
            className="px-4 py-1.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
          >
            Search
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="text-xs border border-stone-200 rounded-lg px-2.5 py-1.5 bg-white"
          >
            <option value="">All cuisines</option>
            {['South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Desserts', 'Healthy', 'Seafood'].map(
              (c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              )
            )}
          </select>
          <label className="text-xs text-stone-600 flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Open only
          </label>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 grid sm:grid-cols-2 gap-3">
        {restaurants.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => void openMenu(r)}
            className="text-left p-3.5 rounded-xl border border-stone-200 hover:border-orange-300 hover:shadow-sm transition bg-white flex flex-col gap-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-stone-900">
                  {r.name} <span className="text-[10px] font-mono text-stone-400">{r.id}</span>
                </p>
                <p className="text-xs text-stone-500">
                  {r.cuisine} • {r.distance_km} km
                </p>
              </div>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  r.is_open ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
                }`}
              >
                {r.is_open ? 'OPEN' : 'CLOSED'}
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-stone-600">
              <span className="flex items-center gap-1">
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" /> {r.rating}
              </span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> ~{r.estimated_eta_minutes} min
              </span>
              <span className="text-emerald-700 font-medium">{r.safe_dish_count} safe dishes</span>
            </div>
            {r.injection_detected && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5 w-fit">
                <ShieldAlert className="w-3 h-3" /> Untrusted prompt injection filtered
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
