// SPDX-License-Identifier: GPL-3.0-or-later
import { metrics } from "./trainer.js";

// Prefer sustained coaching during the scored part. For a missed entry, show the approach.
export function findCorrection(samples, dt) {
  const scored = samples.some((s) => s.score > 0);
  let start = 0,
    best = -1,
    duration = 0.3;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if ((scored ? !s.score : s.f.pose[1] < 0.3) || !s.hint || s.hint === "Держи темп") {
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

export function telemetry(samples, dt, tilt) {
  const rows = [
    "t_s,x_m,height_m,z_m,qx,qy,qz,qw,vx,vy,vz,roll,pitch,throttle,yaw,camera_deg,radius_m,tangent_m_s,aim_deg,battery_v,motor_max,laps,score,hint",
  ];
  samples.forEach(({ f, input, laps, score, hint }, i) => {
    const m = metrics(f, tilt);
    const fields = [i * dt, ...f.pose, ...input, tilt, m.r, m.speed, m.aim, f.voltage, f.peak, laps, score];
    rows.push(fields.map((v) => v.toFixed(5)).join(",") + ',"' + hint.replaceAll('"', '""') + '"');
  });
  return rows.join("\r\n") + "\r\n";
}
