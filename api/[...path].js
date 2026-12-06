/**
 * Adaptador de Vercel: una sola función para todo /api/*.
 * Reconstruye la URL original y reutiliza el mismo handler que el servidor local.
 */
import { handle } from '../src/app.js';

export const config = {
  api: { bodyParser: false },
};

export default async function vercelHandler(req, res) {
  const raw = req.url || '/';
  const queryIndex = raw.indexOf('?');
  const pathname = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  const search = queryIndex === -1 ? '' : raw.slice(queryIndex);
  // Vercel conserva la ruta original aunque el rewrite apunte al servicio.
  const rest = pathname.replace(/^\/api\/?/, '');
  req.url = `/api/${rest}${search}`;
  await handle(req, res);
}
