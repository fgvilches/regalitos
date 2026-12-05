---
tags: [proyecto, regalitos, despliegue, render, postgres]
---

# Despliegue — Render + Postgres

Parte de [[main]].

## Estado actual

| Pieza | Valor |
|---|---|
| App | https://regalitos.onrender.com (Web Service `regalitos`, plan free, Oregon) |
| Base | Render Postgres `regalitos-db`, plan free, Postgres 18 |
| Repo | https://github.com/fgvilches/regalitos (público: la GitHub App de Render no tenía acceso al privado) |
| Driver de datos | `DATABASE_URL` con prefijo `postgres://` → driver `pg`; sin ella, SQLite local |

Verificado en producción: crear sala, cargar regalo, tomar regalo (nombre del tomador oculto al resto), sala de amigo secreto con sorteo, asignaciones privadas sin autosorteo, y bandeja de desarrollo respondiendo 404 fuera de loopback.

**Frío:** el plan free de Render duerme el servicio a los 15 minutos sin tráfico; la primera petición después tarda ~30-50 s.

## Advertencia importante: el Postgres free de Render caduca

Render borra las bases **free** a los **30 días** de creación (`expiresAt` viene en la API). No es un límite de uso: la base deja de existir. Opciones:

1. **Neon free** (permanente, 1 GB): crear proyecto, copiar el connection string y cambiar `DATABASE_URL` en Render. La app no cambia.
2. Recrear la base free de Render cada 30 días (pierde datos).
3. Subir el Postgres de Render a plan pago (~USD 6-7/mes).

## Variables de entorno en Render

| Variable | Valor |
|---|---|
| `DATABASE_URL` | connection string **interna** de `regalitos-db` |
| `HOST` | `0.0.0.0` |
| `REGALITOS_DEV_MAIL` | `0` (la bandeja de desarrollo queda apagada) |
| `RESEND_API_KEY` | opcional; sin ella los correos del sorteo no se entregan |
| `BASE_URL` | opcional; se deriva de `RENDER_EXTERNAL_URL` |

`PORT` lo inyecta Render. `paths.js` ya detecta `RENDER` para escuchar en todas las interfaces.

## Migrar a Neon (recomendado para que sea gratis de verdad)

1. Crear proyecto en Neon (free, sin tarjeta) y copiar el connection string con `?sslmode=require`.
2. En Render → servicio `regalitos` → Environment → editar `DATABASE_URL`.
3. Redesplegar. El esquema se crea solo al arrancar (`initDb` es idempotente).
4. Borrar `regalitos-db` de Render antes de que caduque.

## Correo en producción

Sin `RESEND_API_KEY`, el sorteo funciona y las asignaciones se ven dentro de la sala, pero no se envía ningún correo: quedan en la tabla `outbox`. La bandeja `/dev/mail` está apagada fuera de loopback, así que en producción no es visible.
