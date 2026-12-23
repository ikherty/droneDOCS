// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { radio } from "../docs/public/orbit/radio.js";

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
    use: {
      focus() {
        this.focused = true;
      },
    },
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
  assert.ok(ui.use.disabled);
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
  assert.equal(ui.use.disabled, false);
  assert.ok(ui.use.focused);
  ui.use.onclick();
  assert.deepEqual(pad.read(), [0, 0, 0, -1]);

  const restored = openRadio(gp, storage);
  assert.equal(restored.ui.use.disabled, false);
  restored.ui.use.onclick();
  gp.axes = [-0.07, -0.77, 0, 0.91, -0.87, 0];
  assert.deepEqual(restored.pad.read(), [1, 1, 0.5, 1]);
  gp.id = "Other USB device";
  assert.equal(restored.pad.read(), null);
  assert.equal(restored.pad.connected, false);
  assert.ok(openRadio(gp, storage).ui.use.disabled);
  gp.id = "USB Joystick";
  gp.connected = false;
  assert.equal(pad.read(), null);
  assert.equal(pad.connected, false);
});
