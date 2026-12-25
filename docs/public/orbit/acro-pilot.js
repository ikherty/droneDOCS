// SPDX-License-Identifier: GPL-3.0-or-later
import { axes, clamp, metrics } from "./trainer.js";
import { lessons } from "./lessons.js";

const deg = 180 / Math.PI;
const wrap = (a) => a - 360 * Math.round(a / 360);
// Approximate inverse rate curve of the shipped 5" preset, degrees/s to stick.
const stick = (rate) => Math.sign(rate) * Math.min(1, (Math.sqrt(77 * 77 + 4 * 593 * Math.abs(rate)) - 77) / (2 * 593));

export function orbitTarget(f, target) {
  const { h, r, nx, nz, speed, vx, vy, vz, forward, up, right } = metrics(f);
  if (up[1] < 0) {
    // Restore the horizon first. More thrust here accelerates the descent.
    const roll = deg * Math.atan2(-right[1], up[1]);
    return [stick(8 * wrap(-roll)), 0, 0.015, 0];
  }
  // Feed forward the expected drag at 4 m/s.
  const feed = 1.196;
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

const speed = { roll: 4, split: 5, powerloop: 6 };

// `boost` adds forward tilt, in degrees, for a draggier quad that stalls below the entry speed.
export function runway(id, frame, maneuver, accelerate, boost = 0) {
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
  const tilt = !accelerate ? 0 : clamp((0.24 * speed[id] * deg) / 9.81 + 7 * (speed[id] + vz) + boost, -10, 32 + boost);
  const target = loopExit ? -20 : -tilt;
  const gas = loopExit
    ? clamp(hover + 0.055 * (2 - h) - 0.046 * vy, 0.06, 0.7)
    : clamp(hover + 0.09 * (lessons[id].entry - h) - 0.06 * vy, 0.06, 0.43);
  return [level, -stick(8 * wrap(target - pitch)), gas, -stick(4 * yaw)];
}
