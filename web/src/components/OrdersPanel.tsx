import { CheckCircle2, PackageCheck, XCircle } from 'lucide-react';
import { api } from '../api';
import type { OrderStatus, OrderSummary } from '../types';

const FLOW: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

export function OrdersPanel({
  orders,
  onOrderUpdated,
}: {
  orders: OrderSummary[];
  onOrderUpdated: () => void;
}) {
  const handleCancel = async (orderId: string) => {
    await api.cancelOrder(orderId).catch(() => {});
    onOrderUpdated();
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <PackageCheck className="w-4 h-4 text-orange-600" />
          <h2 className="text-sm font-bold text-stone-900">Live Orders</h2>
        </div>
        <span className="text-[11px] text-emerald-700 font-medium flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          SSE Live
        </span>
      </div>

      <div className="p-4 space-y-3 max-h-96 overflow-y-auto">
        {orders.length === 0 ? (
          <p className="text-xs text-stone-400 text-center py-4">No orders yet. Place one to watch live tracking!</p>
        ) : (
          orders.map((order) => {
            const currentIdx = FLOW.indexOf(order.status);
            const isCancelled = order.status === 'CANCELLED';
            const canCancel = !isCancelled && order.status !== 'DELIVERED';
            return (
              <div key={order.id} className="p-3 rounded-xl border border-stone-200 bg-stone-50/70 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono font-bold text-stone-900">{order.id}</p>
                    <p className="text-[11px] text-stone-500">
                      {order.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isCancelled
                          ? 'bg-red-100 text-red-700'
                          : order.status === 'DELIVERED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-orange-100 text-orange-700'
                      }`}
                    >
                      {isCancelled ? <XCircle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                      {order.status}
                    </span>
                    <p className="text-xs font-bold text-stone-800 mt-1">₹{order.total}</p>
                  </div>
                </div>

                {!isCancelled && (
                  <div className="grid grid-cols-5 gap-1">
                    {FLOW.map((step, idx) => (
                      <div key={step} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full transition-colors ${
                            idx <= currentIdx ? 'bg-orange-500' : 'bg-stone-200'
                          }`}
                        />
                        <p className="text-[9px] text-stone-500 truncate">{step.replaceAll('_', ' ')}</p>
                      </div>
                    ))}
                  </div>
                )}

                {canCancel && (
                  <button
                    type="button"
                    onClick={() => handleCancel(order.id)}
                    className="text-[11px] font-semibold text-red-600 hover:underline"
                  >
                    Cancel order
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
