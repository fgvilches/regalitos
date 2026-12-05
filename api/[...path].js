/**
 * Adaptador de Vercel: una sola función para todo /api/*.
 * Reconstruye la URL original y reutiliza el mismo handler que el servidor local.
 */
import { handle } from '../src/app.js';

export const config = {
  api: { bodyParser: false },
};

export default async function vercelHandler(req, res) {
  const segments = req.query.path;
  const rest = Array.isArray(segments) ? segments.join('/') : segments || '';
  const queryIndex = req.url.indexOf('?');
  const search = queryIndex === -1 ? '' : req.url.slice(queryIndex);
  req.url = `/api/${rest}${search}`;
  await handle(req, res);
}
