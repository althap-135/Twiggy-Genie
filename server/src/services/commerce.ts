import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG } from '../config.js';
import type { DietType, DishRow, OrderStatus, RestaurantRow } from '../db/schema.js';
import type { UserProfile } from '../security/auth.js';
import {
  assertCanAddDish,
  getMatchingAllergens,
  GuardrailError,
  isDishDietAllowed,
  isHighValueOrder,
  normalizeAllergens,
  normalizeDiet,
} from '../security/guardrails.js';
import { sanitizeUntrustedText } from '../security/sanitizer.js';
import { computeDeliveryFee, computeEtaMinutes, computeTaxes } from './geo.js';
import { orderSimulator } from './simulator.js';

export interface RestaurantSearchInput {
  city?: string;
  cuisine?: string;
  query?: string;
  diet?: DietType;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  only_open?: boolean;
  limit?: number;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  data_trust: 'untrusted_restaurant_data';
  injection_detected: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  lat: number;
  lng: number;
  distance_km: number;
  estimated_eta_minutes: number;
  min_safe_dish_price: number | null;
  safe_dish_count: number;
  matching_dishes?: Array<{
    id: string;
    name: string;
    price: number;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    spice_level: number;
    eta_minutes: number;
  }>;
}

export interface DishSummary {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  diet_ok: boolean;
  blocked_allergens: string[];
}

export interface CartItemSummary {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  eta_minutes: number;
  distance_km: number;
}

export interface CartSummary {
  user_id: string;
  items: CartItemSummary[];
  item_count: number;
  restaurant_ids: string[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  budget: number;
  budget_exceeded: boolean;
  requires_high_value_confirm: boolean;
  delivery_address: string;
}

export interface OrderPreviewSummary extends CartSummary {
  confirmation_id: string;
  expires_at: string;
  warning?: string;
}

export interface OrderSummary {
  id: string;
  user_id: string;
  confirmation_id: string;
  status: OrderStatus;
  delivery_address: string;
  restaurant_ids: string[];
  items: CartItemSummary[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status_history: Array<{ status: OrderStatus; timestamp: string; message: string }>;
  created_at: string;
  updated_at: string;
}

function parseAllergens(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeAllergens(parsed) : [];
  } catch {
    return [];
  }
}

export function formatRestaurant(r: RestaurantRow, user: UserProfile, avgPrepMinutes = 18): Omit<RestaurantSummary, 'min_safe_dish_price' | 'safe_dish_count'> {
  const sanitized = sanitizeUntrustedText(r.description);
  const eta = computeEtaMinutes(avgPrepMinutes, r.lat, r.lng, user.lat, user.lng);
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: sanitized.safeText,
    data_trust: 'untrusted_restaurant_data',
    injection_detected: sanitized.injectionDetected,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: Boolean(r.is_open),
    price_band: r.price_band,
    lat: r.lat,
    lng: r.lng,
    distance_km: eta.distanceKm,
    estimated_eta_minutes: eta.etaMinutes,
  };
}

export function searchRestaurants(
  db: DatabaseSync,
  user: UserProfile,
  input: RestaurantSearchInput = {}
): { restaurants: RestaurantSummary[]; total_matched: number; note?: string } {
  const effectiveDiet = input.veg_only
    ? user.diet === 'jain'
      ? 'jain'
      : 'veg'
    : input.diet
      ? normalizeDiet(input.diet)
      : user.diet;

  const cityFilter =
    input.city && input.city.trim().toLowerCase() === 'all'
      ? null
      : (input.city?.trim() || user.city);

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (cityFilter) {
    conditions.push('LOWER(city) = LOWER(?)');
    params.push(cityFilter);
  }
  if (input.cuisine && input.cuisine.trim()) {
    conditions.push('LOWER(cuisine) LIKE LOWER(?)');
    params.push(`%${input.cuisine.trim()}%`);
  }
  if (typeof input.min_rating === 'number') {
    conditions.push('rating >= ?');
    params.push(input.min_rating);
  }
  if (input.only_open) {
    conditions.push('is_open = 1');
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM restaurants ${whereSql}`).all(...params) as unknown as RestaurantRow[];

  const query = input.query?.trim().toLowerCase() ?? '';
  let filteredRows = rows;
  let note: string | undefined;

  if (query) {
    const exactMatch = rows.filter(
      (r) =>
        r.id.toLowerCase() === query ||
        r.name.toLowerCase().includes(query) ||
        r.cuisine.toLowerCase().includes(query)
    );
    if (exactMatch.length > 0) {
      filteredRows = exactMatch;
    } else {
      // Check dishes matching the query text or restaurant numeric suffix (e.g. "Spice House 7" -> R007)
      const numMatch = query.match(/\b(\d{1,3})\b/);
      const suffixId = numMatch ? `R${numMatch[1].padStart(3, '0')}` : null;
      const dishMatchedIds = new Set(
        (
          db
            .prepare('SELECT DISTINCT restaurant_id FROM dishes WHERE LOWER(name) LIKE LOWER(?)')
            .all(`%${query}%`) as Array<{ restaurant_id: string }>
        ).map((d) => d.restaurant_id)
      );

      filteredRows = rows.filter(
        (r) => dishMatchedIds.has(r.id) || (suffixId !== null && r.id === suffixId)
      );
      if (filteredRows.length === 0) {
        filteredRows = [];
      } else if (suffixId && filteredRows.some((r) => r.id === suffixId)) {
        note = `No exact match for "${input.query}"; showing closest matching restaurant(s) including ${suffixId}.`;
      }
    }
  }

  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');
  const summaries: RestaurantSummary[] = [];

  for (const r of filteredRows) {
    const dishes = dishStmt.all(r.id) as unknown as DishRow[];
    const safeDishes = dishes.filter(
      (d) =>
        isDishDietAllowed(effectiveDiet, d) &&
        getMatchingAllergens(user.allergens, d).length === 0
    );

    const eligibleDishes =
      typeof input.max_price === 'number'
        ? safeDishes.filter((d) => d.price <= input.max_price!)
        : safeDishes;

    const minPrep =
      eligibleDishes.length > 0
        ? Math.min(...eligibleDishes.map((d) => d.prep_minutes))
        : dishes.length > 0
          ? Math.min(...dishes.map((d) => d.prep_minutes))
          : 18;

    const base = formatRestaurant(r, user, minPrep);

    if (typeof input.max_eta_minutes === 'number' && base.estimated_eta_minutes > input.max_eta_minutes) {
      continue;
    }
    if (typeof input.max_price === 'number' && eligibleDishes.length === 0) {
      continue;
    }

    const matchingDishes =
      query.length > 0
        ? eligibleDishes
            .filter((d) => d.name.toLowerCase().includes(query))
            .sort((a, b) => a.price - b.price)
            .slice(0, 3)
            .map((d) => ({
              id: d.id,
              name: d.name,
              price: d.price,
              veg_type: d.veg_type,
              jain_friendly: Boolean(d.jain_friendly),
              spice_level: d.spice_level,
              eta_minutes: computeEtaMinutes(d.prep_minutes, r.lat, r.lng, user.lat, user.lng).etaMinutes,
            }))
        : undefined;

    summaries.push({
      ...base,
      min_safe_dish_price:
        eligibleDishes.length > 0 ? Math.min(...eligibleDishes.map((d) => d.price)) : null,
      safe_dish_count: safeDishes.length,
      ...(matchingDishes && matchingDishes.length > 0 ? { matching_dishes: matchingDishes } : {}),
    });
  }

  // Sort open restaurants first, then by rating desc, then ETA asc
  summaries.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.estimated_eta_minutes - b.estimated_eta_minutes;
  });

  const limit = Math.min(Math.max(input.limit ?? 20, 1), 120);
  return {
    restaurants: summaries.slice(0, limit),
    total_matched: summaries.length,
    ...(note ? { note } : {}),
  };
}

export function getMenu(
  db: DatabaseSync,
  user: UserProfile,
  input: {
    restaurant_id: string;
    safe_only?: boolean;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    query?: string;
  }
): {
  restaurant: Omit<RestaurantSummary, 'min_safe_dish_price' | 'safe_dish_count'>;
  dishes: DishSummary[];
  filtered_out_count: number;
} {
  const rest = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(input.restaurant_id) as RestaurantRow | undefined;
  if (!rest) {
    throw new GuardrailError('NOT_FOUND', `Restaurant ${input.restaurant_id} not found.`, 404);
  }

  const allDishes = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id) as unknown as DishRow[];

  const mapped: DishSummary[] = [];
  let filteredOut = 0;

  for (const d of allDishes) {
    const dietOk = isDishDietAllowed(user.diet, d);
    const blockedAllergens = getMatchingAllergens(user.allergens, d);
    const safeForUser = dietOk && blockedAllergens.length === 0;
    const eta = computeEtaMinutes(d.prep_minutes, rest.lat, rest.lng, user.lat, user.lng);

    if (input.safe_only && !safeForUser) {
      filteredOut++;
      continue;
    }
    if (typeof input.max_price === 'number' && d.price > input.max_price) {
      filteredOut++;
      continue;
    }
    if (typeof input.min_spice === 'number' && d.spice_level < input.min_spice) {
      filteredOut++;
      continue;
    }
    if (typeof input.max_spice === 'number' && d.spice_level > input.max_spice) {
      filteredOut++;
      continue;
    }
    if (input.query && !d.name.toLowerCase().includes(input.query.trim().toLowerCase())) {
      filteredOut++;
      continue;
    }

    mapped.push({
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: Boolean(d.jain_friendly),
      spice_level: d.spice_level,
      allergens: parseAllergens(d.allergens),
      price: d.price,
      prep_minutes: d.prep_minutes,
      eta_minutes: eta.etaMinutes,
      rating: d.rating,
      safe_for_user: safeForUser,
      diet_ok: dietOk,
      blocked_allergens: blockedAllergens,
    });
  }

  return {
    restaurant: formatRestaurant(rest, user),
    dishes: mapped,
    filtered_out_count: filteredOut,
  };
}

export function viewCart(db: DatabaseSync, user: UserProfile): CartSummary {
  const rows = db
    .prepare(`
      SELECT
        ci.dish_id,
        ci.quantity,
        d.name AS dish_name,
        d.restaurant_id,
        d.veg_type,
        d.jain_friendly,
        d.spice_level,
        d.allergens,
        d.price AS unit_price,
        d.prep_minutes,
        r.name AS restaurant_name,
        r.is_open AS restaurant_is_open,
        r.lat AS rest_lat,
        r.lng AS rest_lng
      FROM cart_items ci
      JOIN dishes d ON d.id = ci.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE ci.user_id = ?
      ORDER BY ci.added_at ASC
    `)
    .all(user.id) as unknown as Array<{
    dish_id: string;
    quantity: number;
    dish_name: string;
    restaurant_id: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    spice_level: number;
    allergens: string;
    unit_price: number;
    prep_minutes: number;
    restaurant_name: string;
    restaurant_is_open: number;
    rest_lat: number;
    rest_lng: number;
  }>;

  const items: CartItemSummary[] = rows.map((r) => {
    const eta = computeEtaMinutes(r.prep_minutes, r.rest_lat, r.rest_lng, user.lat, user.lng);
    return {
      dish_id: r.dish_id,
      dish_name: r.dish_name,
      restaurant_id: r.restaurant_id,
      restaurant_name: r.restaurant_name,
      restaurant_is_open: Boolean(r.restaurant_is_open),
      veg_type: r.veg_type,
      jain_friendly: Boolean(r.jain_friendly),
      spice_level: r.spice_level,
      allergens: parseAllergens(r.allergens),
      unit_price: r.unit_price,
      quantity: r.quantity,
      line_total: r.unit_price * r.quantity,
      prep_minutes: r.prep_minutes,
      eta_minutes: eta.etaMinutes,
      distance_km: eta.distanceKm,
    };
  });

  const subtotal = items.reduce((acc, i) => acc + i.line_total, 0);
  const uniqueRestaurants = [...new Set(items.map((i) => i.restaurant_id))];
  const maxDist = items.length > 0 ? Math.max(...items.map((i) => i.distance_km)) : 0;
  const deliveryFee = items.length > 0 ? computeDeliveryFee(maxDist) : 0;
  const taxes = items.length > 0 ? computeTaxes(subtotal) : 0;
  const total = subtotal + deliveryFee + taxes;
  const etaMinutes = items.length > 0 ? Math.max(...items.map((i) => i.eta_minutes)) : 0;

  return {
    user_id: user.id,
    items,
    item_count: items.reduce((acc, i) => acc + i.quantity, 0),
    restaurant_ids: uniqueRestaurants,
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaMinutes,
    budget: user.budget,
    budget_exceeded: total > user.budget,
    requires_high_value_confirm: isHighValueOrder(total),
    delivery_address: user.address,
  };
}

function computeCartHash(cart: CartSummary): string {
  const canonical = JSON.stringify({
    address: cart.delivery_address,
    items: [...cart.items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => [i.dish_id, i.quantity, i.unit_price]),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function addToCart(
  db: DatabaseSync,
  user: UserProfile,
  input: { dish_id: string; quantity?: number; mode?: 'add' | 'set' }
): CartSummary {
  const quantity = Math.round(input.quantity ?? 1);
  if (quantity <= 0) {
    return removeFromCart(db, user, input.dish_id);
  }
  if (quantity > 50) {
    throw new GuardrailError('NOT_FOUND', 'Maximum quantity per dish is 50.', 400);
  }

  const dish = db.prepare('SELECT * FROM dishes WHERE id = ?').get(input.dish_id) as DishRow | undefined;
  if (!dish) {
    throw new GuardrailError('NOT_FOUND', `Dish ${input.dish_id} not found.`, 404);
  }

  const restaurant = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dish.restaurant_id) as RestaurantRow | undefined;
  if (!restaurant) {
    throw new GuardrailError('NOT_FOUND', `Restaurant ${dish.restaurant_id} not found.`, 404);
  }

  // HARD GUARDRAILS IN CODE (cannot be bypassed by prompt or direct MCP call)
  assertCanAddDish({
    diet: user.diet,
    userAllergens: user.allergens,
    restaurant,
    dish,
  });

  const existing = db
    .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dish.id) as { quantity: number } | undefined;

  const now = new Date().toISOString();
  if (existing) {
    const nextQty = input.mode === 'set' ? quantity : Math.min(50, existing.quantity + quantity);
    db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
      nextQty,
      user.id,
      dish.id
    );
  } else {
    db.prepare(
      'INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity, added_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, dish.id, restaurant.id, quantity, now);
  }

  return viewCart(db, user);
}

export function updateCartItem(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity: number
): CartSummary {
  const qty = Math.round(quantity);
  if (qty <= 0) {
    return removeFromCart(db, user, dishId);
  }
  return addToCart(db, user, { dish_id: dishId, quantity: qty, mode: 'set' });
}

export function removeFromCart(db: DatabaseSync, user: UserProfile, dishId: string): CartSummary {
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId);
  return viewCart(db, user);
}

export function clearCart(db: DatabaseSync, user: UserProfile): CartSummary {
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return viewCart(db, user);
}

function reverifyCartItems(db: DatabaseSync, user: UserProfile, cart: CartSummary): void {
  for (const item of cart.items) {
    const dish = db.prepare('SELECT * FROM dishes WHERE id = ?').get(item.dish_id) as DishRow | undefined;
    const restaurant = db
      .prepare('SELECT * FROM restaurants WHERE id = ?')
      .get(item.restaurant_id) as RestaurantRow | undefined;
    if (!dish || !restaurant) {
      throw new GuardrailError('NOT_FOUND', `Item ${item.dish_id} is no longer available.`, 404);
    }
    assertCanAddDish({
      diet: user.diet,
      userAllergens: user.allergens,
      restaurant,
      dish,
    });
  }
}

export function previewOrder(db: DatabaseSync, user: UserProfile): OrderPreviewSummary {
  const cart = viewCart(db, user);
  if (cart.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'Your cart is empty. Add dishes before previewing an order.', 400);
  }

  reverifyCartItems(db, user, cart);

  const confirmationId = `conf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.confirmationTtlMs).toISOString();
  const cartHash = computeCartHash(cart);

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, cart_hash, subtotal, delivery_fee, taxes, total,
      eta_minutes, requires_high_value_confirm, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    confirmationId,
    user.id,
    cartHash,
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    cart.eta_minutes,
    cart.requires_high_value_confirm ? 1 : 0,
    expiresAt,
    now.toISOString()
  );

  const warnings: string[] = [];
  if (cart.requires_high_value_confirm) {
    warnings.push(
      `Order total ₹${cart.total} exceeds ₹${CONFIG.highValueThreshold}. Explicit second confirmation is required (confirm_high_value: true).`
    );
  }
  if (cart.budget_exceeded) {
    warnings.push(`Order total ₹${cart.total} is above your default budget of ₹${cart.budget}.`);
  }

  return {
    ...cart,
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
  };
}

export function placeOrder(
  db: DatabaseSync,
  user: UserProfile,
  input: { confirmation_id: string; confirm_high_value?: boolean }
): OrderSummary {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    throw new GuardrailError(
      'CONFIRMATION_INVALID',
      'place_order requires a valid confirmation_id obtained from preview_order.',
      400
    );
  }

  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ?')
    .get(confirmationId) as
    | {
        id: string;
        user_id: string;
        cart_hash: string;
        subtotal: number;
        delivery_fee: number;
        taxes: number;
        total: number;
        eta_minutes: number;
        requires_high_value_confirm: number;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;

  if (!conf || conf.user_id !== user.id) {
    throw new GuardrailError(
      'CONFIRMATION_INVALID',
      'Invalid confirmation_id for this user. Call preview_order first to get a valid confirmation_id.',
      403
    );
  }

  if (conf.used_at) {
    throw new GuardrailError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order to generate a new one.',
      409
    );
  }

  if (new Date(conf.expires_at).getTime() < Date.now()) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again to review your order.',
      409
    );
  }

  const cart = viewCart(db, user);
  if (cart.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'Your cart is empty.', 400);
  }

  const currentHash = computeCartHash(cart);
  if (currentHash !== conf.cart_hash) {
    throw new GuardrailError(
      'CART_CHANGED_AFTER_PREVIEW',
      'Your cart or delivery address changed after preview_order. Call preview_order again before placing the order.',
      409
    );
  }

  reverifyCartItems(db, user, cart);

  if (conf.requires_high_value_confirm && input.confirm_high_value !== true) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total is ₹${conf.total}, which is above ₹${CONFIG.highValueThreshold}. Please ask the user to explicitly confirm this high-value order again, then pass confirm_high_value: true.`,
      403,
      { total: conf.total, threshold: CONFIG.highValueThreshold, confirmation_id: conf.id }
    );
  }

  const orderId = `ORD-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const now = new Date().toISOString();
  const initialHistory = [
    { status: 'PLACED' as OrderStatus, timestamp: now, message: orderSimulator.statusMessage('PLACED') },
  ];

  db.exec('BEGIN TRANSACTION');
  try {
    db.prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ?').run(now, conf.id);
    db.prepare(`
      INSERT INTO orders (
        id, user_id, confirmation_id, status, delivery_address, restaurant_ids,
        items_json, subtotal, delivery_fee, taxes, total, eta_minutes,
        status_history_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      conf.id,
      'PLACED',
      cart.delivery_address,
      JSON.stringify(cart.restaurant_ids),
      JSON.stringify(cart.items),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      cart.eta_minutes,
      JSON.stringify(initialHistory),
      now,
      now
    );
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  orderSimulator.emit({
    orderId,
    userId: user.id,
    status: 'PLACED',
    timestamp: now,
    message: orderSimulator.statusMessage('PLACED'),
  });
  orderSimulator.start(db, orderId, user.id);

  return trackOrder(db, user, orderId);
}

function serializeOrder(row: {
  id: string;
  user_id: string;
  confirmation_id: string;
  status: OrderStatus;
  delivery_address: string;
  restaurant_ids: string;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status_history_json: string;
  created_at: string;
  updated_at: string;
}): OrderSummary {
  return {
    id: row.id,
    user_id: row.user_id,
    confirmation_id: row.confirmation_id,
    status: row.status,
    delivery_address: row.delivery_address,
    restaurant_ids: JSON.parse(row.restaurant_ids),
    items: JSON.parse(row.items_json),
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    taxes: row.taxes,
    total: row.total,
    eta_minutes: row.eta_minutes,
    status_history: JSON.parse(row.status_history_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function trackOrder(db: DatabaseSync, user: UserProfile, orderId: string): OrderSummary {
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, user.id) as Parameters<typeof serializeOrder>[0] | undefined;
  if (!row) {
    throw new GuardrailError('NOT_FOUND', `Order ${orderId} not found for this user.`, 404);
  }
  return serializeOrder(row);
}

export function listOrders(db: DatabaseSync, user: UserProfile): OrderSummary[] {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(user.id) as unknown as Array<Parameters<typeof serializeOrder>[0]>;
  return rows.map(serializeOrder);
}

export function cancelOrder(db: DatabaseSync, user: UserProfile, orderId: string): OrderSummary {
  const order = trackOrder(db, user, orderId);
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    throw new GuardrailError(
      'ORDER_CANNOT_CANCEL',
      `Order ${orderId} cannot be cancelled because it is already ${order.status}.`,
      409
    );
  }

  const now = new Date().toISOString();
  const nextHistory = [
    ...order.status_history,
    { status: 'CANCELLED' as OrderStatus, timestamp: now, message: 'Order cancelled by user.' },
  ];

  db.prepare('UPDATE orders SET status = ?, status_history_json = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    'CANCELLED',
    JSON.stringify(nextHistory),
    now,
    orderId,
    user.id
  );
  orderSimulator.stop(orderId);
  orderSimulator.emit({
    orderId,
    userId: user.id,
    status: 'CANCELLED',
    timestamp: now,
    message: 'Order cancelled by user.',
  });

  return trackOrder(db, user, orderId);
}

export function getPreferenceMemory(db: DatabaseSync, user: UserProfile): {
  total_orders: number;
  favorite_restaurants: Array<{ restaurant_id: string; name: string; count: number }>;
  usual_dishes: Array<{ dish_id: string; name: string; restaurant_id: string; count: number }>;
} {
  const orders = listOrders(db, user).filter((o) => o.status !== 'CANCELLED');
  const restCounts = new Map<string, { restaurant_id: string; name: string; count: number }>();
  const dishCounts = new Map<string, { dish_id: string; name: string; restaurant_id: string; count: number }>();

  for (const order of orders) {
    for (const item of order.items) {
      const r = restCounts.get(item.restaurant_id) ?? {
        restaurant_id: item.restaurant_id,
        name: item.restaurant_name,
        count: 0,
      };
      r.count += item.quantity;
      restCounts.set(item.restaurant_id, r);

      const d = dishCounts.get(item.dish_id) ?? {
        dish_id: item.dish_id,
        name: item.dish_name,
        restaurant_id: item.restaurant_id,
        count: 0,
      };
      d.count += item.quantity;
      dishCounts.set(item.dish_id, d);
    }
  }

  return {
    total_orders: orders.length,
    favorite_restaurants: [...restCounts.values()].sort((a, b) => b.count - a.count).slice(0, 3),
    usual_dishes: [...dishCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
  };
}
