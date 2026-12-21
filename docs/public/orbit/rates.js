// SPDX-License-Identifier: GPL-3.0-or-later
import { clamp } from "./trainer.js";

// Keep integer CLI units in the profile. Scale only the editor values.
// Order matches ratesType_e in the pinned Betaflight controlrate_profile.h.
export const rateTypes = [
  { name: "Betaflight", labels: ["RC Rate", "Super Rate"], scale: [0.01, 0.01], max: [255, 100], preset: [100, 70, 0] },
  { name: "Raceflight", labels: ["Rate, °/с", "Acro+"], scale: [10, 1], max: [200, 255], preset: [36, 80, 0] },
  { name: "KISS", labels: ["RC Rate", "Rate"], scale: [0.01, 0.01], max: [255, 99], preset: [100, 70, 0] },
  { name: "Actual", labels: ["Центр, °/с", "Макс., °/с"], scale: [10, 10], max: [200, 200], preset: [7, 67, 0] },
  { name: "Quick", labels: ["RC Rate", "Макс., °/с"], scale: [0.01, 10], max: [255, 200], preset: [100, 67, 0] },
];
export const rateAxes = ["Roll", "Pitch", "Yaw"];
export function preset(type = 3) {
  return { type, axes: rateAxes.map(() => rateTypes[type].preset.slice()) };
}
export function validRates(profile) {
  if (
    !profile ||
    !Number.isInteger(profile.type) ||
    !rateTypes[profile.type] ||
    !Array.isArray(profile.axes) ||
    profile.axes.length !== 3
  )
    return false;
  const { max } = rateTypes[profile.type];
  return profile.axes.every(
    (row) =>
      Array.isArray(row) &&
      row.length === 3 &&
      row.every(Number.isInteger) &&
      row[0] >= 1 &&
      row[0] <= max[0] &&
      row[1] >= 0 &&
      row[1] <= max[1] &&
      row[2] >= 0 &&
      row[2] <= 100 &&
      (profile.type !== 3 || row[1] >= row[0]) &&
      (profile.type !== 4 || row[1] * 10 >= row[0] * 2),
  );
}

// Magnitude of Betaflight's setpoint (fc/rc.c), for reference sticks and
// the rate preview only. The flight controller always gets the real sticks.
export function degrees(profile, axis, stick) {
  const [rc, rate, expo] = profile.axes[axis];
  const a = Math.abs(clamp(stick)),
    e = expo / 100;
  const factor = (v) => 1 / Math.max(0.01, 1 - v);
  const cubic = a * (1 - e + e * a * a);
  let speed;
  switch (profile.type) {
    case 0:
      speed =
        200 * (rc / 100 + 14.54 * Math.max(0, rc / 100 - 2)) * a * (1 - e + e * a ** 3) * factor((a * rate) / 100);
      break;
    case 1:
      speed = 10 * rc * cubic * (1 + (a * rate) / 100);
      break;
    case 2:
      speed = 2 * rc * cubic * factor((a * rate) / 100);
      break;
    case 3:
      speed = 10 * (rc * a + (rate - rc) * a * a * (1 - e + e * a ** 4));
      break;
    case 4:
      // quickrates_rc_expo is off on the shipped drone.
      speed = 2 * rc * a * factor(cubic * (1 - (2 * rc) / (10 * rate)));
      break;
  }
  return Math.sign(stick) * Math.min(1998, speed);
}

const standard = preset();
export function stickFor(profile, axis, rate) {
  if (!rate) return 0;
  if (Math.abs(rate) >= degrees(profile, axis, 1)) return Math.sign(rate);
  let low = 0,
    high = 1;
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) * 0.5;
    if (degrees(profile, axis, mid) < Math.abs(rate)) low = mid;
    else high = mid;
  }
  return Math.sign(rate) * (low + high) * 0.5;
}

// Controllers produce commands in the 5" reference profile. Convert their
// angular setpoints, never the pilot's input or throttle, to the active rates.
export function mapReference(sticks, profile = standard) {
  if (profile.type === 3 && profile.axes.every(([c, m, e]) => c === 7 && m === 67 && e === 0)) return sticks;
  const out = sticks.slice();
  for (const [axis, ch] of [0, 1, 3].entries()) out[ch] = stickFor(profile, axis, degrees(standard, axis, sticks[ch]));
  return out;
}
