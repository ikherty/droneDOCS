// SPDX-License-Identifier: GPL-3.0-or-later
// Betaflight Configurator over a relay. A web page cannot accept the
// Configurator's connection, so both connect out to the relay (relay/ in the
// repository): the page opens a room and gets a code, the Configurator
// connects to /c/<code>, and the relay passes MSP between them. The page moves
// the bytes in and out of Betaflight's UART1 in the Wasm build (serial_ws_web.c).
import { zero } from "./physics.js";

// On a local copy, ?relay=ws://localhost:8787 points the page at a relay under
// `wrangler dev`. The published page always uses its own relay: whoever runs
// the relay sees and can change the Betaflight settings that pass through it.
const local = typeof location !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const relayUrl = (local && new URLSearchParams(location.search).get("relay")) || "wss://relay.volovod.dev";

// The web Configurator opens a ?connect= link by itself.
export const configuratorLink = (address) => "https://app.betaflight.com/?connect=" + encodeURIComponent(address);

const chunk = 16 * 1024; // the relay's message limit
const keepalive = 30 * 1000;

// `host`: { physics (current instance), flying(), status(text, state, address), closed(physics) }.
// flying() is true while the trainer's own loop steps Betaflight.
// state is "off", "relay" (waiting for the Configurator) or "linked"; address
// is where the Configurator connects, while there is a room.
export function configurator(host) {
  let socket = null,
    address = null,
    linked = null, // the physics instance whose UART is linked
    pending = [],
    timer = 0,
    ping = 0;

  function status(text, state) {
    host.status(text, state, address);
  }
  function send(bytes) {
    for (let i = 0; i < bytes.length; i += chunk) socket.send(bytes.subarray(i, i + chunk));
  }
  // Betaflight answers MSP within a step or two. Outside a flight (menu,
  // review, replay) nothing else steps it, and a background tab barely
  // animates, so the bytes that arrive drive it here. A flight starts with a
  // reset, so these steps do not leak into it.
  function pump(steps = 1) {
    const physics = host.physics;
    if (!linked || !socket || socket.readyState !== WebSocket.OPEN) return;
    if (linked !== physics) {
      // The pilot built another quad while connected.
      linked.serial.link(false);
      physics.serial.link(true);
      linked = physics;
    }
    for (let i = 0; i < steps; i++) {
      while (pending.length) {
        const bytes = pending[0];
        const n = physics.serial.push(bytes);
        if (n < bytes.length) {
          pending[0] = bytes.subarray(n);
          break;
        }
        pending.shift();
      }
      if (!host.flying()) physics.step(zero, false);
      const out = physics.serial.pull();
      if (out.length) send(out);
      else if (!pending.length && i > 0) break;
    }
  }
  const waiting = () =>
    status(
      "Room open. Open the Configurator with the link below, or connect it manually to this address. It works until you disconnect or leave this page.",
      "relay",
    );
  function link(on) {
    if (on && !linked) {
      linked = host.physics;
      linked.serial.link(true);
      pending = [];
      timer = setInterval(() => pump(1), 20);
      status("Configurator connected. Settings it saves stay in this browser for this quad.", "linked");
    } else if (!on && linked) {
      clearInterval(timer);
      const physics = linked;
      linked = null;
      pending = [];
      physics.serial.link(false);
      host.closed(physics);
      if (socket) waiting();
    }
  }
  function close() {
    link(false);
    clearInterval(ping);
    address = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
  }

  return {
    get state() {
      return linked ? "linked" : socket ? "relay" : "off";
    },
    connect(url = relayUrl) {
      close();
      status("Opening a room on the relay…", "relay");
      let opened = false;
      const ws = new WebSocket(url + "/trainer");
      socket = ws;
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        opened = true;
        ping = setInterval(() => ws.readyState === WebSocket.OPEN && !linked && ws.send("ping"), keepalive);
      };
      ws.onmessage = ({ data }) => {
        if (typeof data === "string") {
          if (data.startsWith("room:")) {
            address = url + "/c/" + data.slice(5);
            return waiting();
          }
          if (data === "configurator" || data === "no-configurator") link(data === "configurator");
          return;
        }
        // A Configurator that sends faster than Betaflight reads is not one.
        if (!linked || pending.length > 64) return;
        pending.push(new Uint8Array(data));
        pump(8);
      };
      ws.onclose = ({ reason }) => {
        if (socket !== ws) return;
        socket = null;
        clearInterval(ping);
        link(false);
        address = null;
        status(
          opened
            ? reason || "The relay closed the connection."
            : "Could not reach the relay at " + url + ". Check your connection and try again.",
          "off",
        );
      };
    },
    disconnect() {
      close();
      status("Disconnected from the Configurator.", "off");
    },
    // Keep what the Configurator saved when the page goes away while linked.
    leave() {
      if (linked) link(false);
    },
  };
}
