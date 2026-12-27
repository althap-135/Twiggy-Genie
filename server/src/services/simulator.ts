import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG } from '../config.js';
import type { OrderStatus } from '../db/schema.js';

export const ORDER_FLOW: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export interface OrderStatusEvent {
  orderId: string;
  userId: string;
  status: OrderStatus;
  timestamp: string;
  message: string;
}

const STATUS_MESSAGES: Record<OrderStatus, string> = {
  PLACED: 'Order placed with the restaurant.',
  ACCEPTED: 'Restaurant accepted your order.',
  PREPARING: 'Chef is freshly preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way!',
  DELIVERED: 'Order delivered. Enjoy your meal!',
  CANCELLED: 'Order cancelled.',
};

class OrderSimulator {
  public readonly events = new EventEmitter();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor() {
    this.events.setMaxListeners(100);
  }

  public start(db: DatabaseSync, orderId: string, userId: string, intervalMs = CONFIG.orderSimIntervalMs): void {
    this.stop(orderId);
    if (intervalMs <= 0) return;

    const scheduleNext = () => {
      const timer = setTimeout(() => {
        const row = db
          .prepare('SELECT id, user_id, status, status_history_json FROM orders WHERE id = ?')
          .get(orderId) as
          | { id: string; user_id: string; status: OrderStatus; status_history_json: string }
          | undefined;

        if (!row || row.status === 'CANCELLED' || row.status === 'DELIVERED') {
          this.stop(orderId);
          return;
        }

        const idx = ORDER_FLOW.indexOf(row.status);
        if (idx === -1 || idx >= ORDER_FLOW.length - 1) {
          this.stop(orderId);
          return;
        }

        const nextStatus = ORDER_FLOW[idx + 1];
        const now = new Date().toISOString();
        let history: Array<{ status: OrderStatus; timestamp: string; message: string }> = [];
        try {
          history = JSON.parse(row.status_history_json);
        } catch {
          history = [];
        }
        history.push({ status: nextStatus, timestamp: now, message: STATUS_MESSAGES[nextStatus] });

        db.prepare('UPDATE orders SET status = ?, status_history_json = ?, updated_at = ? WHERE id = ?').run(
          nextStatus,
          JSON.stringify(history),
          now,
          orderId
        );

        const event: OrderStatusEvent = {
          orderId,
          userId,
          status: nextStatus,
          timestamp: now,
          message: STATUS_MESSAGES[nextStatus],
        };
        this.events.emit(`order:${orderId}`, event);
        this.events.emit(`user:${userId}`, event);

        if (nextStatus === 'DELIVERED') {
          this.stop(orderId);
        } else {
          scheduleNext();
        }
      }, intervalMs);

      // Do not keep Node process alive solely for simulator timers (e.g., during tests/CLI).
      timer.unref();
      this.timers.set(orderId, timer);
    };

    scheduleNext();
  }

  public emit(event: OrderStatusEvent): void {
    this.events.emit(`order:${event.orderId}`, event);
    this.events.emit(`user:${event.userId}`, event);
  }

  public stop(orderId: string): void {
    const existing = this.timers.get(orderId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(orderId);
    }
  }

  public statusMessage(status: OrderStatus): string {
    return STATUS_MESSAGES[status] ?? status;
  }

  public stopAll(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

export const orderSimulator = new OrderSimulator();
