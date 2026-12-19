// SPDX-License-Identifier: GPL-3.0-or-later
import { axes, clamp, metrics } from "./trainer.js";
import { lessons } from "./lessons.js";

const deg = 180 / Math.PI;
const wrap = (a) => a - 360 * Math.round(a / 360);
// Approximate inverse rate curve of the shipped 5" preset, degrees/s to stick.
const stick = (rate) => Math.sign(rate) * Math.min(1, (Math.sqrt(77 * 77 + 4 * 593 * Math.abs(rate)) - 77) / (2 * 593));

function orbitPilot(f, t) {
  if (t < 0.5) return [0, 0, 0, 0];
  const { h, r, nx, nz, speed, vx, vy, vz, forward, up, right } = metrics(f);
  // Feed forward the expected drag at 4 m/s.
  const feed = 1.196;
  const target = 4 * clamp((t - 3.5) / 3, 0, 1);
  const length = Math.max(2, r);
  const radial = -((speed * speed) / length + (r - 5) * 3.2);
  const ax = nx * radial + 2.6 * (nz * feed * target - vx);
  const az = nz * radial + 2.6 * (-nx * feed * target - vz);
  const yaw = Math.atan2(-forward[0], -forward[2]);
  const err = Math.atan2(nx, nz) - yaw;
  const rate = deg * (speed / length + 4 * Math.sin(err));
  // Project the desired thrust and the turn about world up onto the body rate axes.
  const lean = (axis) => (8 * deg * (axis[0] * ax + axis[1] * 9.81 + axis[2] * az)) / Math.hypot(ax, 9.81, az);
  const gas = clamp(0.218 + 0.093 * (2 - h) - 0.064 * vy + 0.105 * (1 - up[1]), 0.06, 0.55);
  return [stick(lean(right) + rate * forward[1]), stick(lean(forward) - rate * right[1]), gas, stick(-rate * up[1])];
}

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
const speed = { roll: 4, split: 5, powerloop: 6 };

export function demo(id, frame, t) {
  if (id === "orbit") return orbitPilot(frame, t);
  if (t < 0.35) return [0, 0, 0, 0];
  const maneuver = t >= start[id];
  if (maneuver) {
    const row = pulses[id].find(([until]) => t < until);
    if (row) return [row[1], row[2], row[3], 0];
  }
  const { forward, up, right } = axes(frame.pose);
  const [, h, , , , , , , vy, vz] = frame.pose;
  const pitch = deg * Math.atan2(forward[1], -forward[2]);
  const roll = deg * Math.atan2(-right[1], up[1]);
  const yaw = deg * Math.atan2(forward[0], -forward[2]);
  const level = stick(8 * wrap(-roll));
  const hover = 0.216 + 0.105 * (1 - up[1]);
  if (maneuver && id === "split") {
    // After the half-roll the pitch axis is reversed in runway coordinates.
    return [
      level,
      stick(8 * wrap(-165 - pitch)),
      clamp(hover + 0.065 * (4 - h) - 0.06 * vy, 0.06, 0.68),
      stick(5 * wrap(180 - yaw)),
    ];
  }
  const loopExit = maneuver && id === "powerloop";
  const tilt = t < 1.6 ? 0 : clamp((0.24 * speed[id] * deg) / 9.81 + 7 * (speed[id] + vz), -10, 32);
  const target = loopExit ? -20 : -tilt;
  const gas = loopExit
    ? clamp(hover + 0.055 * (2 - h) - 0.046 * vy, 0.06, 0.7)
    : clamp(hover + 0.09 * (lessons[id].entry - h) - 0.06 * vy, 0.06, 0.43);
  return [level, -stick(8 * wrap(target - pitch)), gas, -stick(4 * yaw)];
}
