// SPDX-License-Identifier: GPL-3.0-or-later
// Orbit Lab relay. A web page cannot accept Betaflight Configurator's
// connection, so both connect out to this Worker: the trainer opens a room and
// gets a code, the Configurator connects to /c/<code>, and the room passes MSP
// bytes between the two. One Durable Object per room; nothing is stored.
/* global WebSocketPair, WebSocketRequestResponsePair */
import { DurableObject } from "cloudflare:workers";

const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i
const codeLength = 10;
const codePath = new RegExp(`^/c/([${alphabet}]{${codeLength}})$`);

export const limits = {
  message: 16 * 1024, // bytes in one WebSocket message
  rate: 32 * 1024, // bytes per second, each way
  burst: 128 * 1024, // `dump all` is about 30 KB
  frame: 256, // a message costs at least this many bytes, so tiny ones are counted too
  idle: 5 * 60 * 1000, // no MSP for this long closes the room
  session: 60 * 60 * 1000, // a room lives at most this long
  check: 60 * 1000,
};

// Close codes the trainer shows to the pilot.
const closing = {
  replaced: { code: 4000, reason: "Another Configurator connected with this code." },
  session: { code: 4001, reason: "The relay session ended after an hour. Connect again." },
  idle: { code: 4002, reason: "The relay closed the room after five idle minutes. Connect again." },
  flood: { code: 4003, reason: "Too much data for the relay." },
  trainer: { code: 4004, reason: "The trainer left." },
  unexpected: { code: 4005, reason: "Only MSP bytes can pass through the relay." },
};

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(codeLength));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

// A list such as "https://propwashservice.com http://localhost:*", where *
// stands for any run of host or port characters. Clients outside a browser
// send no Origin; the check only keeps other web sites from using the relay.
export function originAllowed(origin, list = "") {
  if (!origin) return true;
  return list
    .split(/\s+/)
    .filter(Boolean)
    .some((pattern) => {
      const source = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
      return new RegExp(`^${source}$`).test(origin);
    });
}

const text = (body, status) => new Response(body + "\n", { status, headers: { "Content-Type": "text/plain" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") !== "websocket") {
      return url.pathname === "/"
        ? text("Orbit Lab relay for Betaflight Configurator: https://propwashservice.com/orbit/", 200)
        : text("Not found", 404);
    }
    const origin = request.headers.get("Origin");
    let role, code;
    if (url.pathname === "/trainer") {
      if (!originAllowed(origin, env.TRAINER_ORIGINS)) return text("Origin not allowed", 403);
      const ip = request.headers.get("CF-Connecting-IP") ?? "local";
      if (env.ROOMS && !(await env.ROOMS.limit({ key: ip })).success) return text("Too many rooms, wait a minute", 429);
      role = "trainer";
      code = newCode();
    } else {
      const match = url.pathname.match(codePath);
      if (!match) return text("Not found", 404);
      if (!originAllowed(origin, env.CONFIGURATOR_ORIGINS)) return text("Origin not allowed", 403);
      const ip = request.headers.get("CF-Connecting-IP") ?? "local";
      if (env.JOINS && !(await env.JOINS.limit({ key: ip })).success)
        return text("Too many attempts, wait a minute", 429);
      role = "configurator";
      code = match[1];
    }
    const headers = new Headers(request.headers);
    headers.set("X-Orbit-Role", role);
    headers.set("X-Orbit-Code", code);
    return env.ROOM.get(env.ROOM.idFromName(code)).fetch(new Request(request, { headers }));
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Lost when the room hibernates, which only happens after quiet seconds.
    this.buckets = new Map();
    // Keepalive while the trainer waits, answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    const role = request.headers.get("X-Orbit-Role");
    const [client, server] = Object.values(new WebSocketPair());
    const now = Date.now();
    if (role === "trainer") {
      if (this.sockets("trainer").length) return text("Room taken, try again", 409);
      this.ctx.acceptWebSocket(server, ["trainer"]);
      server.serializeAttachment({ opened: now, active: now });
      server.send("room:" + request.headers.get("X-Orbit-Code"));
      await this.ctx.storage.setAlarm(now + limits.check);
      return new Response(null, { status: 101, webSocket: client });
    }
    const [trainer] = this.sockets("trainer");
    if (!trainer) return text("No trainer is waiting for this code", 404);
    for (const old of this.sockets("configurator")) old.close(closing.replaced.code, closing.replaced.reason);
    this.ctx.acceptWebSocket(server, ["configurator"]);
    this.touch(trainer, now);
    trainer.send("configurator");
    // The Configurator asks for the "binary" subprotocol.
    const asked = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(/\s*,\s*/);
    const headers = asked.includes("binary") ? { "Sec-WebSocket-Protocol": "binary" } : {};
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  sockets(role, except) {
    return this.ctx.getWebSockets(role).filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  // The last traffic, kept on the trainer's socket so that it survives
  // hibernation; written at most once per check interval.
  touch(trainer, now = Date.now()) {
    const state = trainer.deserializeAttachment();
    if (now - state.active < limits.check / 2) return;
    trainer.serializeAttachment({ ...state, active: now });
  }

  // Token bucket per direction. A Configurator that reconnects keeps its bucket.
  take(role, size) {
    const bytes = Math.max(size, limits.frame);
    const now = Date.now();
    const bucket = this.buckets.get(role) ?? { tokens: limits.burst, at: now };
    bucket.tokens = Math.min(limits.burst, bucket.tokens + ((now - bucket.at) * limits.rate) / 1000);
    bucket.at = now;
    this.buckets.set(role, bucket);
    if (bucket.tokens < bytes) return false;
    bucket.tokens -= bytes;
    return true;
  }

  webSocketMessage(ws, message) {
    // Only MSP bytes travel; the trainer's "ping" is answered without reaching here.
    if (typeof message === "string") return this.shut(closing.unexpected);
    const [role] = this.ctx.getTags(ws);
    if (message.byteLength > limits.message || !this.take(role, message.byteLength)) return this.shut(closing.flood);
    const [trainer] = this.sockets("trainer");
    const [configurator] = this.sockets("configurator");
    if (trainer) this.touch(trainer);
    (role === "trainer" ? configurator : trainer)?.send(message);
  }

  webSocketClose(ws) {
    const [role] = this.ctx.getTags(ws);
    if (role === "trainer") return this.shut(closing.trainer);
    if (this.sockets("configurator", ws).length) return;
    const [trainer] = this.sockets("trainer");
    trainer?.send("no-configurator");
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }

  async alarm() {
    const [trainer] = this.sockets("trainer");
    if (!trainer) return this.shut();
    const now = Date.now();
    const { opened, active } = trainer.deserializeAttachment();
    if (now - opened > limits.session) return this.shut(closing.session);
    if (now - active > limits.idle) return this.shut(closing.idle);
    await this.ctx.storage.setAlarm(now + limits.check);
  }

  async shut({ code, reason } = closing.trainer) {
    // One line per closed room in Workers Logs; no codes or addresses.
    if (code !== closing.trainer.code) console.log("room closed:", code, reason);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(code, reason);
      } catch {
        // already closed
      }
    }
    await this.ctx.storage.deleteAlarm();
  }
}
