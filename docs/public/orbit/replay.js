// SPDX-License-Identifier: GPL-3.0-or-later
import { metrics } from "./trainer.js";

// Freeze the coach's progress alongside the pose so scrubbing never shows the final state.
export function record(f, input, coach) {
  const { hint, score, laps, stage, warning, progress, roll, pull, gates, target, turn } = coach;
  const sample = { f, input, hint, score };
  if (laps !== undefined) return { ...sample, laps, progress: laps / 2 };
  return { ...sample, stage, warning, progress, roll, pull, gates, target, turn: turn ?? 0 };
}

// Prefer sustained coaching during the scored part. For a missed entry, show the approach.
export function findCorrection(samples, dt) {
  const scored = samples.some((s) => s.stage ?? s.score > 0);
  let start = 0,
    best = -1,
    duration = 0.3;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (
      (scored ? !(s.stage ?? s.score) : s.f.pose[1] < 0.3) ||
      s.warning === false ||
      !s.hint ||
      s.hint === "Держи темп"
    ) {
      start = i + 1;
      continue;
    }
    if (s.hint !== samples[start].hint) start = i;
    const length = (i - start + 1) * dt;
    if (length > duration) {
      duration = length;
      best = start;
    }
  }
  return best;
}

export function telemetry(samples, dt, tilt, course = "orbit") {
  const orbit = course === "orbit";
  const extra = orbit
    ? "radius_m,tangent_m_s,aim_deg,battery_v,motor_max,laps"
    : "battery_v,motor_max,roll_deg,pitch_back_deg,heading_change_deg,passes,stage,progress,trick";
  const rows = [
    "t_s,x_m,height_m,z_m,qx,qy,qz,qw,vx,vy,vz,roll,pitch,throttle,yaw,camera_deg," + extra + ",score,hint",
  ];
  samples.forEach((s, i) => {
    const { f, input, score, hint } = s;
    const fields = [i * dt, ...f.pose, ...input, tilt];
    if (orbit) {
      const m = metrics(f, tilt);
      fields.push(m.r, m.speed, m.aim, f.voltage, f.peak, s.laps);
    } else {
      fields.push(f.voltage, f.peak, s.roll, s.pull, s.turn, s.gates, s.stage, s.progress, course);
    }
    fields.push(score);
    rows.push(
      fields.map((v) => (typeof v === "number" ? v.toFixed(5) : v)).join(",") + ',"' + hint.replaceAll('"', '""') + '"',
    );
  });
  return rows.join("\r\n") + "\r\n";
}
