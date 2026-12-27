import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Handle both dev (server/src) and compiled production (dist/server/src)
const up2 = path.resolve(__dirname, '../..');
const up3 = path.resolve(__dirname, '../../..');
export const ROOT_DIR = fs.existsSync(path.join(up2, 'twiggy_genie_v1')) ? up2 : up3;
export const DATASET_DIR = path.join(ROOT_DIR, 'twiggy_genie_v1');

export const CONFIG = {
  port: Number(process.env.PORT ?? 3001),
  jwtSecret: process.env.JWT_SECRET ?? 'twiggy-dev-secret-change-in-production-2026',
  dbPath: process.env.DB_PATH
    ? path.resolve(ROOT_DIR, process.env.DB_PATH)
    : path.join(ROOT_DIR, 'data', 'twiggy.db'),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS ?? 6000),
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_MS ?? 5 * 60 * 1000),
  highValueThreshold: 2000,
  tokenTtlSeconds: 60 * 60 * 24 * 7, // 7 days
};

export interface CityInfo {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITIES: Record<string, CityInfo> = {
  bengaluru: {
    name: 'Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: 'Indiranagar 100 Feet Road, Bengaluru',
  },
  mumbai: {
    name: 'Mumbai',
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: 'Bandra West, Linking Road, Mumbai',
  },
  delhi: {
    name: 'Delhi',
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: 'Connaught Place, Block B, New Delhi',
  },
  hyderabad: {
    name: 'Hyderabad',
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: 'Jubilee Hills, Road No. 36, Hyderabad',
  },
  chennai: {
    name: 'Chennai',
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: 'Adyar, Sardar Patel Road, Chennai',
  },
  pune: {
    name: 'Pune',
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: 'Koregaon Park, Lane 6, Pune',
  },
};

export function resolveCity(city?: string | null): CityInfo {
  if (!city) return CITIES.bengaluru;
  const key = city.trim().toLowerCase();
  if (key === 'bangalore') return CITIES.bengaluru;
  if (key === 'new delhi') return CITIES.delhi;
  return CITIES[key] ?? {
    name: city.trim(),
    lat: CITIES.bengaluru.lat,
    lng: CITIES.bengaluru.lng,
    defaultAddress: `${city.trim()} City Centre`,
  };
}
