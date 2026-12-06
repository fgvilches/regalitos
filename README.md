# Regalitos

Salas de regalos con dos modos: **lista compartida** (todos ven qué quiere cada uno y reservan regalos sin repetir) y **amigo secreto** (listas de deseos, sorteo sin autosorteo; cada uno ve su asignación al entrar).

Node 26. Local sin dependencias (SQLite nativo con `node:sqlite`); en producción usa Postgres con la única dependencia `pg`. Frontend vanilla con glass oscuro.

## Arrancar

```bash
cd regalitos
node server.js                    # http://127.0.0.1:4321 (solo este Mac)
HOST=0.0.0.0 node server.js       # además accesible desde el celular en la misma red
```

Con `HOST=0.0.0.0` la app queda en `http://<tu-ip-local>:4321`, pero la bandeja de correo sigue respondiendo **solo** a quien entra desde este equipo (loopback).

Variables: `PORT`, `HOST`, `BASE_URL`, `REGALITOS_DATA` (carpeta de datos, por defecto `./data`), `REGALITOS_DEV_MAIL` (0/1 para la bandeja de correo local), y opcionalmente `RESEND_API_KEY` + `RESEND_FROM` para enviar correos reales.

## Probar

```bash
node tests/e2e.mjs      # 44 pruebas contra un servidor real y base temporal
```

## Estructura

```
server.js            servidor HTTP: rutas base, sesión por cookie, estáticos
src/db.js            esquema SQLite y migración
src/http.js          helpers de JSON, cookies y validación
src/router.js        router con segmentos :param
src/rooms.js         crear/unir salas, payload de sala
src/gifts.js         modo lista: regalos, tomar/soltar
src/secret.js        modo secreto: listas de deseo, sorteo
src/mail.js          correos (bandeja local + Resend opcional)
public/              landing, sala y bandeja de desarrollo
docs/                documentación por área
```

Detalle en [docs/main.md](docs/main.md).
