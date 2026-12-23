# Orbit Lab relay

Betaflight Configurator connects to a flight controller over a WebSocket, but a web page cannot accept connections.
This Cloudflare Worker sits between them:

1. In Orbit Lab, **Quad → Connect Configurator** opens a WebSocket to `/trainer`. The relay creates a room and sends
   back a random 10-character code.
2. The page shows `https://app.betaflight.com/?connect=wss://<relay>/c/<code>`. The web Configurator opens that link
   and connects by itself. The desktop Configurator takes the same address as a manual port.
3. The room passes binary MSP messages between the two sockets. The trainer feeds them to Betaflight's UART1 in the
   Wasm build.

Each room is one Durable Object with WebSocket hibernation. Nothing is stored.

## Limits

- One trainer and one Configurator per room. A newer Configurator replaces the older one (after Save and Reboot it
  reconnects). Only the trainer creates rooms, at most 10 a minute per IP.
- Messages up to 16 KB, 32 KB/s each way with a 128 KB burst. More closes the room.
- A room closes after 5 minutes without MSP traffic and after an hour in any case.
- Browsers must come from `TRAINER_ORIGINS` / `CONFIGURATOR_ORIGINS` in `wrangler.jsonc`. Clients without an `Origin`
  header (the desktop Configurator, scripts) are let through: the check only stops other web sites.
- On the Workers Free plan the account stops serving requests for the rest of the UTC day when it hits a limit. It is
  never billed.

## Run locally

```sh
npm install
npx wrangler dev --port 8787
```

Open the trainer with `?relay=ws://localhost:8787`, for example `http://localhost:5173/orbit/?relay=ws://localhost:8787`.
The end-to-end test runs against it:

```sh
ORBIT_RELAY=ws://127.0.0.1:8787 npm test # in the repository root
```

## Deploy to your own Cloudflare account

1. `npx wrangler login`.
2. In `wrangler.jsonc`, set `routes` to a domain on that account, or remove `routes` and set `"workers_dev": true`.
3. `npx wrangler deploy`.
4. Point `relayUrl` in `docs/public/orbit/configurator.js` at the new address (`wss://…`).
