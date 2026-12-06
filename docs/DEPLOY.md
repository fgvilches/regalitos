---
tags: [proyecto, regalitos, despliegue, vercel, render, neon, postgres]
---

# Despliegue

Parte de [[main]].

## Estado

| Pieza | Valor |
|---|---|
| App | **https://regalitos-rosy.vercel.app** (Vercel, plan Hobby — no duerme) |
| Base | **Neon** `regalitos` (`dark-lab-02641193`, Postgres 18, aws-us-east-2) — free permanente |
| Respaldo | https://regalitos.onrender.com (Render free, duerme a los 15 min) |
| Repo | https://github.com/fgvilches/regalitos (público) |
| Local | SQLite si no hay `DATABASE_URL` |

La app usa `DATABASE_URL`: con prefijo `postgres://` va a Postgres (`pg`), sin ella usa SQLite. La suite corre **40/40** en ambos modos (`DATABASE_URL=... node tests/e2e.mjs` para probar contra Neon).

Verificado en Vercel: crear sala por UI, regalo, claim con nombre oculto al resto, sala de amigo secreto con sorteo (sin autosorteo, receptores únicos), `/s/:code` sirviendo la sala y `/dev/mail` en 404.

## Configuración de Vercel

`vercel.json` usa **Vercel Services** (beta, obligatorio desde 2026 para proyectos Node con estáticos):

```json
{
  "services": {
    "web": { "root": "public/", "rewrites": [{ "source": "/s/:code", "destination": "/room.html" }] },
    "api": { "root": ".", "entrypoint": "api/[...path].js" }
  },
  "rewrites": [
    { "source": "/api/(.*)", "destination": { "type": "service", "service": "api" } },
    { "source": "/(.*)", "destination": { "type": "service", "service": "web" } }
  ]
}
```

- `src/app.js` exporta `handle(req, res)`; `server.js` solo hace `listen` en local.
- `api/[...path].js` reconstruye la ruta desde `req.url` (Vercel la conserva) y usa `bodyParser: false`.
- `db.js` importa `node:sqlite` de forma perezosa y usa pool de 3 conexiones cuando `VERCEL`.
- `mail.js` tolera filesystem de solo lectura: el correo queda en la tabla `outbox`.

### Variables en Vercel

| Variable | Valor |
|---|---|
| `DATABASE_URL` | Neon pooled (`...-pooler...neon.tech/neondb?sslmode=require`), en production/preview/development |

### Redesplegar

```bash
cd ~/Desktop/code/regalitos
vercel --prod --yes
```

El CLI quedó autenticado como `fgvilches`. El deploy por push no está activo (no se instaló la GitHub App).

## Notas

- El Postgres free de Render (`regalitos-db`) sigue existiendo como respaldo sin uso y **caduca el 4 de enero de 2027**.
- Sin `RESEND_API_KEY` los correos del sorteo no se entregan: la asignación se ve dentro de la sala y queda en `outbox`. La UI lo dice explícitamente (`draw.delivered`).
- La bandeja `/dev/mail` y `/api/dev/mail` **nunca** existen en Vercel ni en Render: `devMailAllowed` falla cerrada cuando detecta `VERCEL` o `RENDER`, sin importar el flag.
- Los tests crean salas de prueba: si se corren contra Neon, limpiar después (`DELETE FROM rooms WHERE name LIKE 'Sala %'`).
