// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { createPhysics } from "../docs/public/orbit/physics.js";
import { configurator } from "../docs/public/orbit/configurator.js";

// A running relay: `npx wrangler dev` in relay/, then
// ORBIT_RELAY=ws://127.0.0.1:8787 npm test
const relay = process.env.ORBIT_RELAY;
const msp = (cmd) => Uint8Array.from([36, 77, 60, 0, cmd, cmd]); // $M< with no payload
const until = async (check, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (check()) return;
  throw Error("timed out");
};

test("Betaflight answers MSP through the page's UART buffer", async () => {
  const physics = await createPhysics();
  physics.reset();
  assert.equal(physics.serial.push(msp(1)), 0, "nothing is taken before the link");
  assert.ok(physics.serial.link(true));
  assert.equal(physics.serial.push(msp(2)), 6);
  let reply = new Uint8Array();
  for (let i = 0; i < 5 && !reply.length; i++) {
    physics.step([0, 0, 0, 0], false);
    reply = physics.serial.pull();
  }
  assert.equal(Buffer.from(reply).toString("latin1"), "$M>\x04\x02BTFL\x1a"); // MSP_FC_VARIANT
  physics.serial.link(false);
});

test("a reboot and the CLI over the UART do not stall Betaflight", async () => {
  const physics = await createPhysics();
  physics.reset();
  physics.serial.link(true);
  const run = (steps) => {
    const bytes = [];
    for (let i = 0; i < steps; i++) {
      physics.step([0, 0, 0, 0], false);
      bytes.push(...physics.serial.pull());
    }
    return Buffer.from(bytes).toString("latin1");
  };
  const type = (text) => physics.serial.push(new TextEncoder().encode(text));
  physics.serial.push(msp(68)); // MSP_REBOOT: the reply survives the reboot
  assert.equal(run(10), "$M>\x01D\x00E");
  physics.serial.push(msp(2));
  assert.match(run(5), /BTFL/);
  type("#");
  assert.match(run(400), /Entering CLI Mode/);
  type("dump all\n"); // about 30 KB in one step, more than SimITL's 1400-byte buffer
  assert.ok(run(400).length > 25000);
  type("set anti_gravity_gain = 60\nsave\n");
  assert.match(run(400), /Rebooting/);
  physics.serial.push(msp(2));
  assert.match(run(5), /BTFL/);
  assert.match(physics.cli("get anti_gravity_gain"), /anti_gravity_gain = 60/);
  physics.serial.link(false);
});

test(
  "the relay carries MSP between the Configurator and the trainer",
  { skip: (!relay && "set ORBIT_RELAY to a running relay") || (typeof WebSocket === "undefined" && "needs Node 22") },
  async () => {
    const physics = await createPhysics();
    physics.reset();
    const states = [];
    let address = null,
      closed = null;
    const link = configurator({
      physics,
      flying: () => false,
      status: (text, state, room) => (states.push(text), (address = room)),
      closed: (p) => (closed = p),
    });
    const open = (url) => {
      const ws = new WebSocket(url, ["binary"]);
      ws.binaryType = "arraybuffer";
      ws.replies = [];
      ws.onmessage = ({ data }) => ws.replies.push(Buffer.from(data));
      return ws;
    };
    try {
      link.connect(relay);
      await until(() => address);
      assert.match(address, /\/c\/[a-z2-9]{10}$/);

      const first = open(address);
      await until(() => first.readyState === WebSocket.OPEN);
      assert.equal(first.protocol, "binary");
      first.send(msp(1));
      await until(() => link.state === "linked" && Buffer.concat(first.replies).length >= 9);
      assert.equal(Buffer.concat(first.replies).subarray(0, 5).toString("latin1"), "$M>\x03\x01"); // MSP_API_VERSION

      // A Configurator reconnecting after Save and Reboot replaces the old link.
      const second = open(address);
      await until(() => second.readyState === WebSocket.OPEN && first.readyState === WebSocket.CLOSED);
      second.send(msp(2));
      await until(() => Buffer.concat(second.replies).includes("BTFL"));
      assert.equal(link.state, "linked");
      second.close();
      await until(() => closed === physics);
      assert.equal(link.state, "relay");

      // Codes that were never handed out lead nowhere.
      const stranger = open(address.replace(/[a-z2-9]{10}$/, "aaaaaaaaaa"));
      await until(() => stranger.readyState === WebSocket.CLOSED);
    } finally {
      link.disconnect();
    }
  },
);
