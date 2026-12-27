import { Router, type Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { requireAuth } from '../security/auth.js';
import { GuardrailError } from '../security/guardrails.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  getPreferenceMemory,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from '../services/commerce.js';
import { orderSimulator, type OrderStatusEvent } from '../services/simulator.js';

function handleErr(res: Response, err: unknown): void {
  if (err instanceof GuardrailError) {
    res.status(err.statusCode).json({ error: err.toJSON() });
    return;
  }
  console.error('[commerce] error:', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
}

export function createCommerceRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.get('/restaurants', auth, (req, res) => {
    try {
      const q = req.query;
      const result = searchRestaurants(db, req.user!, {
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        query: typeof q.query === 'string' ? q.query : undefined,
        veg_only: q.veg_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta ? Number(q.max_eta) : undefined,
        only_open: q.only_open === 'true',
        limit: q.limit ? Number(q.limit) : 25,
      });
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.get('/restaurants/:id/menu', auth, (req, res) => {
    try {
      const q = req.query;
      const result = getMenu(db, req.user!, {
        restaurant_id: req.params.id,
        safe_only: q.safe_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice: q.min_spice ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice ? Number(q.max_spice) : undefined,
        query: typeof q.query === 'string' ? q.query : undefined,
      });
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.get('/cart', auth, (req, res) => {
    try {
      res.json({ cart: viewCart(db, req.user!) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.post('/cart/items', auth, (req, res) => {
    const schema = z.object({
      dish_id: z.string().min(1),
      quantity: z.number().int().min(1).max(50).optional().default(1),
      mode: z.enum(['add', 'set']).optional().default('add'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }
    try {
      res.json({ cart: addToCart(db, req.user!, parsed.data) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.put('/cart/items/:dishId', auth, (req, res) => {
    const schema = z.object({ quantity: z.number().int().min(0).max(50) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }
    try {
      res.json({ cart: updateCartItem(db, req.user!, req.params.dishId, parsed.data.quantity) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.delete('/cart/items/:dishId', auth, (req, res) => {
    try {
      res.json({ cart: removeFromCart(db, req.user!, req.params.dishId) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.delete('/cart', auth, (req, res) => {
    try {
      res.json({ cart: clearCart(db, req.user!) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.post('/orders/preview', auth, (req, res) => {
    try {
      res.json({ preview: previewOrder(db, req.user!) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.post('/orders', auth, (req, res) => {
    const schema = z.object({
      confirmation_id: z.string().min(1),
      confirm_high_value: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }
    try {
      res.status(201).json({ order: placeOrder(db, req.user!, parsed.data) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.get('/orders', auth, (req, res) => {
    try {
      res.json({
        orders: listOrders(db, req.user!),
        preferences: getPreferenceMemory(db, req.user!),
      });
    } catch (err) {
      handleErr(res, err);
    }
  });

  // Live SSE stream for ALL orders belonging to the authenticated user (G3!)
  router.get('/orders/stream', auth, (req, res) => {
    const userId = req.user!.id;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const listener = (event: OrderStatusEvent) => {
      res.write(`event: order_status\ndata: ${JSON.stringify(event)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    orderSimulator.events.on(`user:${userId}`, listener);
    req.on('close', () => {
      clearInterval(heartbeat);
      orderSimulator.events.off(`user:${userId}`, listener);
    });
  });

  router.get('/orders/:id', auth, (req, res) => {
    try {
      res.json({ order: trackOrder(db, req.user!, req.params.id) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.post('/orders/:id/cancel', auth, (req, res) => {
    try {
      res.json({ order: cancelOrder(db, req.user!, req.params.id) });
    } catch (err) {
      handleErr(res, err);
    }
  });

  router.get('/orders/:id/stream', auth, (req, res) => {
    try {
      const order = trackOrder(db, req.user!, req.params.id);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(
        `event: order_status\ndata: ${JSON.stringify({
          orderId: order.id,
          userId: order.user_id,
          status: order.status,
          timestamp: order.updated_at,
          message: order.status_history[order.status_history.length - 1]?.message ?? order.status,
        })}\n\n`
      );

      const listener = (event: OrderStatusEvent) => {
        res.write(`event: order_status\ndata: ${JSON.stringify(event)}\n\n`);
      };
      const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15000);

      orderSimulator.events.on(`order:${order.id}`, listener);
      req.on('close', () => {
        clearInterval(heartbeat);
        orderSimulator.events.off(`order:${order.id}`, listener);
      });
    } catch (err) {
      handleErr(res, err);
    }
  });

  return router;
}
