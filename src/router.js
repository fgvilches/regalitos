/**
 * Router mínimo: tabla de rutas con segmentos `:param`.
 * Cada ruta: { method, path, handler(ctx) }
 * ctx = { req, res, db, me, params, query, body, room, setSession, clearSession, baseUrl }
 */
export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, path, handler) {
    const segments = path.split('/').filter(Boolean);
    this.routes.push({ method: method.toUpperCase(), segments, handler });
    return this;
  }

  get(path, handler) { return this.add('GET', path, handler); }
  post(path, handler) { return this.add('POST', path, handler); }
  put(path, handler) { return this.add('PUT', path, handler); }
  patch(path, handler) { return this.add('PATCH', path, handler); }
  delete(path, handler) { return this.add('DELETE', path, handler); }

  match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    let pathExists = false;
    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i += 1) {
        const seg = route.segments[i];
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(parts[i]);
        } else if (seg !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      pathExists = true;
      if (route.method === method) return { handler: route.handler, params };
    }
    if (pathExists) return { methodNotAllowed: true };
    return null;
  }
}
