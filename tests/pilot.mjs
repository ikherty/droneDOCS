// SPDX-License-Identifier: GPL-3.0-or-later
// Independent input source for regression tests. Retain the original timed
// manoeuvres to exercise the state-based instructor with a different pilot.
import { orbitTarget, runway } from "../docs/public/orbit/acro-pilot.js";
import { clamp } from "../docs/public/orbit/trainer.js";
// Timed stick moves between feedback-controlled approach and recovery.
// Each row holds the sticks until the given time (seconds since arming).
const pulses = {
  roll: [
    [3.43, 0, 0, 0.41],
    [4.09, 0.9, 0, 0.015],
  ],
  split: [
    [4.02, 0.91, 0, 0.03],
    [4.05, 0, 0, 0.04],
    [4.27, 0, -0.55, 0.055],
    [4.5, 0, -0.55, 0.345],
    [4.74, 0, -0.55, 0.405],
  ],
  powerloop: [
    [5.43, 0, -0.46, 0.5],
    [5.78, 0, -0.46, 0.26],
    [6.63, 0, -0.43, 0.04],
    [7.16, 0, -0.46, 0.31],
  ],
};
const start = { roll: 3.3, split: 3.7, powerloop: 4.88 };

export function demo(id, frame, t) {
  if (id === "orbit") return t < 0.5 ? [0, 0, 0, 0] : orbitTarget(frame, 4 * clamp((t - 3.5) / 3, 0, 1));
  if (t < 0.35) return [0, 0, 0, 0];
  const maneuver = t >= start[id];
  if (maneuver) {
    const row = pulses[id].find(([until]) => t < until);
    if (row) return [row[1], row[2], row[3], 0];
  }
  return runway(id, frame, maneuver, t >= 1.6);
}
