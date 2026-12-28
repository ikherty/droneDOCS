// SPDX-License-Identifier: GPL-3.0-or-later
import { BoxGeometry, CylinderGeometry } from "./vendor/three.js";

// Y points up. Flights start at the origin facing down the negative Z axis.
export const gate = { distance: 8, halfWidth: 2.5, height: 4, thickness: 0.28 };
const { distance: s, halfWidth: w, height: h, thickness: t } = gate;
export const gateBars = [
  ...[-1, 1].map((side) => new BoxGeometry(t, h, t).translate(side * (w + t / 2), h / 2, -s)),
  new BoxGeometry(2 * w + 2 * t, t, t).translate(0, h + t / 2, -s),
];

const beacon = new CylinderGeometry(0.28, 0.28, 4, 32).translate(0, 2, -5);
export const fields = { orbit: [beacon], roll: [], split: [], powerloop: gateBars, free: gateBars };

// libfpv copies these surfaces on load. The flat floor is always present.
export function loadField(wasm, id) {
  const parts = fields[id].map((g) => g.toNonIndexed().getAttribute("position").array);
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  let offset = wasm._obstacleBuffer(length / 9) / Float32Array.BYTES_PER_ELEMENT;
  for (const part of parts) {
    wasm.HEAPF32.set(part, offset);
    offset += part.length;
  }
  if (wasm._applyField()) throw Error(wasm.UTF8ToString(wasm._errorText()));
}
