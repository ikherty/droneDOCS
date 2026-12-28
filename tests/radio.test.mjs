// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { defaultProfile, radio } from "../docs/public/orbit/radio.js";

// Exercise the dialog through its buttons with a saved browser profile and
// an inverted throttle axis. No real device, browser storage or timers.
function openRadio(gp, storage) {
  const ui = {
    radio: {
      open: true,
      close() {
        this.open = false;
        this.onclose();
      },
    },
    device: {
      value: "",
      replaceChildren(...options) {
        this.value = options[0]?.value ?? "";
      },
    },
    axes: {
      replaceChildren(...parts) {
        this.children = parts;
      },
      append(...parts) {
        this.children.push(...parts);
      },
    },
    calibrate: {},
    use: {},
    keyboard: {},
    warning: {},
    prompt: {},
  };
  const pad = radio({
    document: { getElementById: (id) => ui[id], createElement: () => ({}) },
    navigator: { getGamepads: () => [null, gp] },
    Option: class {
      constructor(label, value) {
        this.label = label;
        this.value = value;
      }
    },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
  pad.update();
  return { pad, ui };
}

test("USB calibration learns all four axes, survives a reload and rejects a replacement radio", () => {
  const storage = new Map();
  const gp = { index: 1, id: "USB Joystick", connected: true, axes: [0.86, -0.02, 0.04, 0.12, -0.07, 0] };
  const { pad, ui } = openRadio(gp, storage);
  assert.equal(ui.use.disabled, false);
  assert.match(ui.prompt.textContent, /default AETR/i);
  assert.equal(ui.calibrate.textContent, "Calibrate");
  const accept = (patch) => {
    Object.assign(gp.axes, patch);
    ui.calibrate.onclick();
  };
  accept({}); // start
  accept({}); // neutral, throttle fully down
  accept({}); // no movement: do not advance
  assert.match(ui.warning.textContent, /one new axis/);
  accept({ 3: 0.91 });
  accept({ 3: -0.7 });
  accept({ 3: 0.12, 1: -0.77 });
  accept({ 1: 0.85 });
  accept({ 1: -0.02, 0: -1 });
  accept({ 0: 0.86 });
  accept({ 4: -0.87 });
  accept({ 4: 0.94 });
  // Calibrated: the radio is in use right away.
  assert.ok(pad.connected);
  assert.ok(ui.use.disabled);
  assert.match(ui.prompt.textContent, /ready/);
  assert.deepEqual(pad.read(), [0, 0, 0, -1]);

  const restored = openRadio(gp, storage);
  assert.equal(restored.ui.use.disabled, false);
  restored.ui.use.onclick();
  gp.axes = [-0.07, -0.77, 0, 0.91, -0.87, 0];
  assert.deepEqual(restored.pad.read(), [1, 1, 0.5, 1]);
  gp.id = "Other USB device";
  assert.equal(restored.pad.read(), null);
  assert.equal(restored.pad.connected, false);
  assert.equal(openRadio(gp, storage).ui.use.disabled, false);
  assert.equal(openRadio({ ...gp, axes: [0, 0, 0] }, storage).ui.use.disabled, true);
  gp.id = "USB Joystick";
  gp.connected = false;
  assert.equal(pad.read(), null);
  assert.equal(pad.connected, false);
});

test("a radio uses default AETR mapping automatically until calibrated or switched to keyboard", () => {
  const storage = new Map();
  const gp = { index: 1, id: "USB Joystick", connected: true, axes: [0.5, -0.5, 0, 1] };
  assert.deepEqual(defaultProfile(), [
    { index: 0, center: 0, low: -1, high: 1 },
    { index: 1, center: 0, low: -1, high: 1 },
    { index: 2, center: 0, low: -1, high: 1 },
    { index: 3, center: 0, low: -1, high: 1 },
  ]);
  const fresh = openRadio(gp, storage);
  assert.equal(fresh.pad.scan(), "connected");
  assert.ok(fresh.pad.connected);
  assert.equal(fresh.pad.calibrated, false);
  assert.equal(fresh.pad.scan(), "");
  const [roll, pitch, throttle, yaw] = fresh.pad.read();
  assert.ok(roll > 0.49 && roll < 0.5 && pitch < -0.49 && pitch > -0.5 && throttle === 0.5 && yaw === 1);
  assert.equal(storage.size, 0);

  fresh.ui.keyboard.onclick();
  assert.equal(fresh.pad.scan(), "");
  assert.equal(fresh.pad.connected, false);

  const axes = (index, low, high) => ({ index, low, high, center: (low + high) / 2 });
  storage.set(
    "orbit-pad-v2:USB Joystick:4",
    JSON.stringify([axes(0, -1, 1), axes(1, -1, 1), axes(2, -1, 1), axes(3, -1, 1)]),
  );
  const known = openRadio(gp, storage);
  assert.equal(known.pad.scan(), "connected");
  assert.ok(known.pad.connected);
  assert.ok(known.pad.calibrated);
  assert.equal(known.pad.scan(), "");

  known.ui.keyboard.onclick();
  assert.equal(known.pad.scan(), "");
  assert.equal(known.pad.connected, false);
  known.ui.radio.open = true;
  known.pad.update();
  known.ui.use.onclick();
  assert.ok(known.pad.connected);
  assert.ok(known.pad.calibrated);

  const shortPad = openRadio({ index: 2, id: "Mini Pad", connected: true, axes: [0, 0, 0] }, storage);
  assert.equal(shortPad.pad.scan(), "");
  assert.equal(shortPad.pad.connected, false);
});
