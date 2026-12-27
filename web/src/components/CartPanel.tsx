import { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { CartSummary, OrderPreviewSummary, OrderSummary } from '../types';

export function CartPanel({
  cart,
  onCartChange,
  onOrderPlaced,
}: {
  cart: CartSummary | null;
  onCartChange: (cart: CartSummary) => void;
  onOrderPlaced: (order: OrderSummary) => void;
}) {
  const [preview, setPreview] = useState<OrderPreviewSummary | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleQty = async (dishId: string, qty: number) => {
    setError('');
    try {
      const res = await api.updateCartItem(dishId, qty);
      onCartChange(res.cart);
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handlePreview = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.previewOrder();
      setPreview(res.preview);
      setHighValueChecked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setLoading(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setError('');
    setLoading(true);
    try {
      const res = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_confirm ? highValueChecked : false
      );
      setPreview(null);
      setHighValueChecked(false);
      onOrderPlaced(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to place order');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    setError('');
    const res = await api.clearCart();
    onCartChange(res.cart);
    setPreview(null);
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-orange-600" />
          <h2 className="text-sm font-bold text-stone-900">Live Cart</h2>
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">
            {cart?.item_count ?? 0}
          </span>
        </div>
        {cart && cart.items.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="text-xs text-stone-400 hover:text-red-600 flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      <div className="p-4 space-y-3 flex-1 overflow-y-auto">
        {!cart || cart.items.length === 0 ? (
          <div className="text-center py-8 text-stone-400 text-sm">
            Your cart is empty. Ask Genie or pick safe dishes from Browse.
          </div>
        ) : (
          <>
            <div className="space-y-2.5">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-stone-900 truncate">{item.dish_name}</p>
                      <p className="text-[11px] text-stone-500 truncate">
                        {item.restaurant_name} • Spice {item.spice_level}/5
                      </p>
                    </div>
                    <span className="text-sm font-bold text-stone-800 shrink-0">₹{item.line_total}</span>
                  </div>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-[11px] text-stone-500 flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {item.eta_minutes} min
                    </span>
                    <div className="flex items-center gap-1.5 bg-white border border-stone-200 rounded-lg px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                        className="p-1 text-stone-600 hover:text-orange-600"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-bold w-5 text-center">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                        className="p-1 text-stone-600 hover:text-orange-600"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-stone-100 pt-3 space-y-1.5 text-xs text-stone-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span>₹{cart.delivery_fee}</span>
              </div>
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span>₹{cart.taxes}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-stone-900 pt-1 border-t border-stone-100">
                <span>Total (ETA ~{cart.eta_minutes}m)</span>
                <span>₹{cart.total}</span>
              </div>
            </div>

            {cart.requires_high_value_confirm && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>Total exceeds ₹2,000. Explicit second confirmation is required before placing order.</span>
              </div>
            )}
            {cart.budget_exceeded && !cart.requires_high_value_confirm && (
              <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-xs text-orange-800">
                Above your default budget of ₹{cart.budget}.
              </div>
            )}

            {error && <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

            {!preview ? (
              <button
                type="button"
                disabled={loading}
                onClick={handlePreview}
                className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {loading ? 'Generating preview...' : 'Preview Order'}
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <ShieldCheck className="w-4 h-4" />
                  Preview Ready (confirmation_id minted)
                </div>
                <p className="text-[11px] font-mono text-emerald-700 break-all">{preview.confirmation_id}</p>
                <p className="text-[11px] text-emerald-800">Deliver to: {preview.delivery_address}</p>

                {preview.requires_high_value_confirm && (
                  <label className="flex items-start gap-2 text-xs text-amber-900 bg-amber-100/80 p-2 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValueChecked}
                      onChange={(e) => setHighValueChecked(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I explicitly re-confirm placing this high-value order of ₹{preview.total}.</span>
                  </label>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="flex-1 py-2 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loading || (preview.requires_high_value_confirm && !highValueChecked)}
                    onClick={handlePlace}
                    className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    {loading ? 'Placing...' : `Place ₹${preview.total}`}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
