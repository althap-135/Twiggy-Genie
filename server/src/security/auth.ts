import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { CONFIG, resolveCity } from '../config.js';
import type { DatabaseSync } from 'node:sqlite';
import type { DietType, UserRow } from '../db/schema.js';
import { GuardrailError, normalizeAllergens, normalizeDiet } from './guardrails.js';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  is_eval_user: boolean;
  created_at: string;
  updated_at: string;
}

export interface TokenPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf-8');
}

export function signToken(user: Pick<UserRow, 'id' | 'email'>, ttlSeconds = CONFIG.tokenTtlSeconds): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies TokenPayload)
  );
  const sig = crypto
    .createHmac('sha256', CONFIG.jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', CONFIG.jwtSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(base64UrlDecode(payload)) as TokenPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function serializeUser(row: UserRow): UserProfile {
  let allergens: string[] = [];
  try {
    const parsed = JSON.parse(row.allergens);
    if (Array.isArray(parsed)) allergens = normalizeAllergens(parsed);
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens,
    budget: row.budget,
    is_eval_user: Boolean(row.is_eval_user),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getUserById(db: DatabaseSync, userId: string): UserProfile | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? serializeUser(row) : null;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  // Allow query token ONLY for EventSource SSE endpoints
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export function createUserRecord(
  db: DatabaseSync,
  input: {
    email: string;
    name: string;
    password?: string;
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    budget?: number;
    isEvalUser?: boolean;
  }
): { user: UserProfile; token: string } {
  const id = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const cityInfo = resolveCity(input.city);
  const now = new Date().toISOString();
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Number.isFinite(input.budget) && (input.budget ?? 0) > 0 ? Math.round(input.budget!) : 500;
  const passwordHash = hashPassword(input.password ?? crypto.randomBytes(24).toString('hex'));

  db.prepare(`
    INSERT INTO users (
      id, email, name, password_hash, city, address, lat, lng,
      diet, allergens, budget, is_eval_user, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.toLowerCase().trim(),
    input.name.trim(),
    passwordHash,
    cityInfo.name,
    input.address?.trim() || cityInfo.defaultAddress,
    input.lat ?? cityInfo.lat,
    input.lng ?? cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.isEvalUser ? 1 : 0,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
  const user = serializeUser(row);
  const token = signToken(row);
  return { user, token };
}

export function updateUserProfile(
  db: DatabaseSync,
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): UserProfile {
  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  if (!current) {
    throw new GuardrailError('NOT_FOUND', 'User not found', 404);
  }

  const nextCity = patch.city ? resolveCity(patch.city) : null;
  const name = patch.name?.trim() || current.name;
  const city = nextCity ? nextCity.name : current.city;
  const address = patch.address?.trim() || (nextCity ? nextCity.defaultAddress : current.address);
  const lat = patch.lat ?? (nextCity ? nextCity.lat : current.lat);
  const lng = patch.lng ?? (nextCity ? nextCity.lng : current.lng);
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const allergens =
    patch.allergens !== undefined
      ? JSON.stringify(normalizeAllergens(patch.allergens))
      : current.allergens;
  const budget =
    patch.budget !== undefined && Number.isFinite(patch.budget) && patch.budget > 0
      ? Math.round(patch.budget)
      : current.budget;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ?, updated_at = ?
    WHERE id = ?
  `).run(name, city, address, lat, lng, diet, allergens, budget, now, userId);

  return getUserById(db, userId)!;
}

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
    }
  }
}

export function requireAuth(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing Bearer token' } });
      return;
    }
    const payload = verifyToken(token);
    if (!payload) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } });
      return;
    }
    const user = getUserById(db, payload.sub);
    if (!user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User not found' } });
      return;
    }
    req.user = user;
    next();
  };
}
