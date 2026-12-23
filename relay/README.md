# Orbit Lab relay

Betaflight Configurator connects to a flight controller over a WebSocket, but a web page cannot accept connections.
This Cloudflare Worker sits between them:

1. In Orbit Lab, **Quad → Open Betaflight Configurator** opens a WebSocket to `/trainer`. The relay creates a room
   and sends back a random 10-character code.
2. The page sends the new tab to `https://app.betaflight.com/?connect=wss://<relay>/c/<code>`, and the web
   Configurator connects by itself. The desktop Configurator takes the same address as a manual port.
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

The Workers Free plan is enough: Durable Objects on SQLite and the rate limits are included, and nothing is billed. A
card is not needed. Everything below runs from this folder; the dashboard is only needed to create the account and,
optionally, to look at logs.

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up). Open **Workers & Pages** once so that the
   account gets its `<name>.workers.dev` subdomain.
2. Install Wrangler and sign in. The login opens a browser and stores a token for this machine:

   ```sh
   npm install
   npx wrangler login
   npx wrangler whoami # shows the account the relay will go to
   ```

3. Choose the address in `wrangler.jsonc`:
   - **Your own domain** already added to this Cloudflare account: set `routes` to
     `[{ "pattern": "relay.example.com", "custom_domain": true }]`. Wrangler creates the DNS record and the
     certificate.
   - **No domain**: remove `routes` and set `"workers_dev": true`. The relay lives at
     `orbit-relay.<name>.workers.dev`.
4. Deploy. The first deploy also creates the Durable Object class from `migrations`; the dashboard cannot do that by
   itself, which is why the relay is deployed with Wrangler rather than pasted into the online editor:

   ```sh
   npx wrangler deploy
   ```

   The output lists the bindings (`ROOM`, `ROOMS`, `JOINS`, the two origin lists) and the address.

5. Check it: `curl https://<address>/` answers with a short text, and with the trainer running locally
   `ORBIT_RELAY=wss://<address> npm test` in the repository root runs the end-to-end test.
6. Point `relayUrl` in `docs/public/orbit/configurator.js` at the new address (`wss://…`).

Other useful commands: `npx wrangler tail` streams the relay's logs, and `npx wrangler deploy` again after any change
to `src/` or `wrangler.jsonc`. If the site moves to another domain, add it to `TRAINER_ORIGINS`.
