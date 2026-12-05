import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const DATA_DIR = process.env.REGALITOS_DATA || path.join(ROOT, 'data');
export const OUTBOX_DIR = path.join(DATA_DIR, 'outbox');
export const DB_FILE = process.env.REGALITOS_DB || path.join(DATA_DIR, 'app.db');
export const PORT = Number(process.env.PORT || 4321);
// En un PaaS (Render) se escucha en todas las interfaces; local sigue en loopback.
export const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const vercelHost =
  process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || null;

export const BASE_URL =
  process.env.BASE_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  (vercelHost ? `https://${vercelHost}` : null) ||
  `http://${HOST}:${PORT}`;

