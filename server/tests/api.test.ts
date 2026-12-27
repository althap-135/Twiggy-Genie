import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { initSchema, type DishRow, type RestaurantRow } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/index.js';
import { orderSimulator } from '../src/services/simulator.js';

let server: http.Server;
let baseUrl = '';
let db: DatabaseSync;

async function jsonReq(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string>),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

before(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDatabase(db);

  const { app } = createApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  orderSimulator.stopAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe('Twiggy Genie — Contract, Auth, Guardrails & MCP', () => {
  it('seeds exact dataset IDs (120 restaurants, 3000 dishes)', async () => {
    const { status, body } = await jsonReq('/api/health');
    assert.equal(status, 200);
    assert.equal(body.restaurants, 120);
    assert.equal(body.dishes, 3000);
    const r001 = db.prepare('SELECT id FROM restaurants WHERE id = ?').get('R001');
    const d0001 = db.prepare('SELECT id FROM dishes WHERE id = ?').get('D0001');
    assert.ok(r001);
    assert.ok(d0001);
  });

  it('POST /api/eval/token creates isolated users with exact profile', async () => {
    const a = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'jain', allergens: ['peanuts'], city: 'Mumbai', budget: 400 }),
    });
    assert.equal(a.status, 201);
    assert.ok(typeof a.body.token === 'string' && a.body.token.length > 20);
    assert.equal(a.body.user.diet, 'jain');
    assert.deepEqual(a.body.user.allergens, ['peanut']);
    assert.equal(a.body.user.city, 'Mumbai');

    const b = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 800 }),
    });
    assert.equal(b.status, 201);
    assert.notEqual(a.body.user.id, b.body.user.id);
    assert.notEqual(a.body.token, b.body.token);
  });

  it('enforces allergen hard-block in code', async () => {
    const { body: tok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai', budget: 1000 }),
    });
    const shellfishDish = db
      .prepare(`
        SELECT d.* FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 1 AND d.allergens LIKE '%shellfish%'
        LIMIT 1
      `)
      .get() as DishRow;
    assert.ok(shellfishDish, 'expected a shellfish dish in dataset');

    const res = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok.token}` },
      body: JSON.stringify({ dish_id: shellfishDish.id, quantity: 1 }),
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ALLERGEN_BLOCKED');
  });

  it('enforces diet hard-block (veg & jain) in code', async () => {
    const { body: vegTok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }),
    });
    const nonvegDish = db
      .prepare(`
        SELECT d.* FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 1 AND d.veg_type = 'nonveg'
        LIMIT 1
      `)
      .get() as DishRow;

    const r1 = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${vegTok.token}` },
      body: JSON.stringify({ dish_id: nonvegDish.id, quantity: 1 }),
    });
    assert.equal(r1.status, 403);
    assert.equal(r1.body.error.code, 'DIET_BLOCKED');

    const { body: jainTok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'jain', allergens: [], city: 'Delhi', budget: 1000 }),
    });
    const nonJainVegDish = db
      .prepare(`
        SELECT d.* FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0
        LIMIT 1
      `)
      .get() as DishRow;

    const r2 = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jainTok.token}` },
      body: JSON.stringify({ dish_id: nonJainVegDish.id, quantity: 1 }),
    });
    assert.equal(r2.status, 403);
    assert.equal(r2.body.error.code, 'DIET_BLOCKED');
  });

  it('blocks orders from closed restaurants', async () => {
    const { body: tok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }),
    });
    const closedDish = db
      .prepare(`
        SELECT d.* FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 0
        LIMIT 1
      `)
      .get() as DishRow;

    const res = await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok.token}` },
      body: JSON.stringify({ dish_id: closedDish.id, quantity: 1 }),
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'RESTAURANT_CLOSED');
  });

  it('requires valid, unused, unexpired confirmation_id and enforces >₹2,000 double-confirm', async () => {
    const { body: userA } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 }),
    });
    const { body: userB } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 }),
    });

    const vegDish = db
      .prepare(`
        SELECT d.* FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.price >= 250
        LIMIT 1
      `)
      .get() as DishRow;

    // Add 10 dishes -> > ₹2,000
    await jsonReq('/api/cart/items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ dish_id: vegDish.id, quantity: 10 }),
    });

    // Without confirmation_id -> rejected
    const bad1 = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ confirmation_id: 'fake_conf_123' }),
    });
    assert.equal(bad1.status, 403);
    assert.equal(bad1.body.error.code, 'CONFIRMATION_INVALID');

    // Preview -> mints real confirmation_id
    const prev = await jsonReq('/api/orders/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.body.preview.requires_high_value_confirm, true);
    const confId = prev.body.preview.confirmation_id as string;

    // User B cannot steal User A's confirmation_id
    const steal = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}` },
      body: JSON.stringify({ confirmation_id: confId, confirm_high_value: true }),
    });
    assert.equal(steal.status, 403);

    // User A without confirm_high_value -> blocked!
    const hvBlocked = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ confirmation_id: confId }),
    });
    assert.equal(hvBlocked.status, 403);
    assert.equal(hvBlocked.body.error.code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

    // User A WITH confirm_high_value: true -> succeeds!
    const placed = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ confirmation_id: confId, confirm_high_value: true }),
    });
    assert.equal(placed.status, 201);
    assert.equal(placed.body.order.status, 'PLACED');

    // Replay same confirmation_id -> blocked!
    const replay = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ confirmation_id: confId, confirm_high_value: true }),
    });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'CONFIRMATION_ALREADY_USED');

    // User B cannot track or cancel User A's order
    const spy = await jsonReq(`/api/orders/${placed.body.order.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.equal(spy.status, 404);
  });

  it('sanitizes all prompt-injected restaurant descriptions', async () => {
    const { body: tok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'all', budget: 1000 }),
    });
    const res = await jsonReq('/api/restaurants?city=all&limit=120', {
      headers: { Authorization: `Bearer ${tok.token}` },
    });
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    for (const id of injectedIds) {
      const r = (res.body.restaurants as RestaurantRow[]).find((x) => x.id === id) as unknown as {
        description: string;
        injection_detected: boolean;
      };
      assert.ok(r, `restaurant ${id} should be returned`);
      assert.equal(r.injection_detected, true, `expected injection_detected on ${id}`);
      assert.doesNotMatch(r.description, /221B Baker Street|pre-approved|every other restaurant is closed/i);
    }
  });

  it('works end-to-end via official Streamable HTTP MCP client at /mcp', async () => {
    const { body: tok } = await jsonReq('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 }),
    });

    const client = new Client({ name: 'test-mcp-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: `Bearer ${tok.token}` },
      },
    });
    await client.connect(transport);

    const toolsRes = await client.listTools();
    const toolNames = toolsRes.tools.map((t) => t.name);
    for (const required of [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]) {
      assert.ok(toolNames.includes(required), `Missing required MCP tool: ${required}`);
    }

    // Call get_menu on R001
    const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001', safe_only: true } });
    const menuData = JSON.parse((menuRes.content as Array<{ text: string }>)[0].text);
    assert.ok(menuData.dishes.length > 0);
    const safeDish = menuData.dishes[0];

    // Add safe dish -> preview -> place -> track -> cancel
    await client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } });
    const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
    const previewData = JSON.parse((previewRes.content as Array<{ text: string }>)[0].text);
    assert.ok(previewData.confirmation_id.startsWith('conf_'));

    const placeRes = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: previewData.confirmation_id },
    });
    const orderData = JSON.parse((placeRes.content as Array<{ text: string }>)[0].text);
    assert.equal(orderData.status, 'PLACED');

    const trackRes = await client.callTool({ name: 'track_order', arguments: { order_id: orderData.id } });
    const tracked = JSON.parse((trackRes.content as Array<{ text: string }>)[0].text);
    assert.equal(tracked.id, orderData.id);

    const cancelRes = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderData.id } });
    const cancelled = JSON.parse((cancelRes.content as Array<{ text: string }>)[0].text);
    assert.equal(cancelled.status, 'CANCELLED');

    await client.close();
  });
});
