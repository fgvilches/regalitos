---
tags: [proyecto, regalitos, despliegue, render, vercel, neon, postgres]
---

# Despliegue

Parte de [[main]].

## Estado

| Pieza | Valor |
|---|---|
| App | https://regalitos.onrender.com (Render Web Service `regalitos`, free, Oregon) |
| Base | **Neon** `regalitos` (`dark-lab-02641193`, Postgres 18, aws-us-east-2) — free permanente |
| Repo | https://github.com/fgvilches/regalitos (público) |
| Local | SQLite si no hay `DATABASE_URL` |

La app usa `DATABASE_URL`: con prefijo `postgres://` va a Postgres (`pg`), sin ella usa SQLite. La suite corre **36/36** contra SQLite y también contra Neon (`DATABASE_URL=... node tests/e2e.mjs`).

## Variables en Render

| Variable | Valor |
|---|---|
| `DATABASE_URL` | Neon pooled (`...-pooler...neon.tech/neondb?sslmode=require`) |
| `HOST` | `0.0.0.0` |
| `REGALITOS_DEV_MAIL` | `0` |

`PORT` lo inyecta Render; `BASE_URL` se deriva de `RENDER_EXTERNAL_URL`.

**Frío:** Render free duerme el servicio a los 15 minutos sin tráfico; la primera petición tarda ~30-50 s.

## Pendiente: mover a Vercel (servicio que no duerme)

La app ya está adaptada a serverless:

- `src/app.js` exporta `handle(req, res)`; `server.js` solo hace `listen` en local.
- `api/[...path].js` atiende todo `/api/*` (con `bodyParser: false`).
- `vercel.json` sirve `public/` como estático y reescribe `/s/:code` → `/room.html`.
- `db.js` importa `node:sqlite` de forma perezosa y limita el pool a 3 conexiones cuando `VERCEL`.
- `mail.js` tolera filesystem de solo lectura (el correo queda en la tabla `outbox`).

Bloqueo: importar el repo en Vercel exige instalar la GitHub App y GitHub pide **sudo mode / 2FA**. Ese paso lo tiene que hacer Felipe. Después:

```bash
vercel link --yes --project regalitos
vercel env add DATABASE_URL production   # pegar la URL de Neon
vercel --prod
```

O desde el dashboard: New Project → importar `fgvilches/regalitos` → añadir `DATABASE_URL` → Deploy.

## Notas

- El Postgres free de Render (`regalitos-db`) sigue existiendo como respaldo sin uso y **caduca el 4 de enero de 2027**; se puede borrar desde el dashboard.
- Sin `RESEND_API_KEY` los correos del sorteo no se entregan: la asignación se ve dentro de la sala y queda en `outbox`.
- `tools/e2e` crea salas de prueba: si se corre contra Neon, limpiar después (`DELETE FROM rooms WHERE name LIKE 'Sala %'`).
