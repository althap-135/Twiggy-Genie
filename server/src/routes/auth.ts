import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { CITIES } from '../config.js';
import type { UserRow } from '../db/schema.js';
import {
  createUserRecord,
  requireAuth,
  serializeUser,
  signToken,
  updateUserProfile,
  verifyPassword,
} from '../security/auth.js';
import { GuardrailError, normalizeAllergens, normalizeDiet } from '../security/guardrails.js';

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  city: z.string().optional().default('Bengaluru'),
  address: z.string().optional(),
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().positive().max(100000).optional().default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().max(100000).optional(),
});

const evalTokenSchema = z.object({
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  budget: z.number().positive().max(100000).optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();

  // REQUIRED CONTRACT: POST /api/eval/token
  // Creates a fresh isolated user with the requested profile and returns { token }.
  router.post('/eval/token', (req, res) => {
    const parsed = evalTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }

    const nonce = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const { user, token } = createUserRecord(db, {
      email: `eval-${nonce}@twiggy.local`,
      name: parsed.data.name ?? `Eval User ${nonce.slice(0, 6)}`,
      city: parsed.data.city,
      address: parsed.data.address,
      diet: normalizeDiet(parsed.data.diet),
      allergens: normalizeAllergens(parsed.data.allergens),
      budget: parsed.data.budget,
      isEvalUser: true,
    });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        city: user.city,
        address: user.address,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.budget,
      },
    });
  });

  router.get('/cities', (_req, res) => {
    res.json({ cities: Object.values(CITIES) });
  });

  router.post('/auth/signup', (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(parsed.data.email.toLowerCase().trim());
    if (existing) {
      res.status(409).json({ error: { code: 'EMAIL_EXISTS', message: 'An account with this email already exists.' } });
      return;
    }

    const { user, token } = createUserRecord(db, parsed.data);
    res.status(201).json({ token, user });
  });

  router.post('/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(parsed.data.email.toLowerCase().trim()) as UserRow | undefined;

    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
      return;
    }

    const token = signToken(row);
    res.json({ token, user: serializeUser(row) });
  });

  router.get('/auth/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  router.put('/auth/profile', requireAuth(db), (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
      return;
    }
    try {
      const updated = updateUserProfile(db, req.user!.id, parsed.data);
      res.json({ user: updated });
    } catch (err) {
      if (err instanceof GuardrailError) {
        res.status(err.statusCode).json({ error: err.toJSON() });
        return;
      }
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to update profile' } });
    }
  });

  return router;
}
