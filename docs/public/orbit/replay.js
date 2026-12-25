// SPDX-License-Identifier: GPL-3.0-or-later
import { metrics, orbitErrors } from "./trainer.js";
import { rateTypes, preset } from "./rates.js";

// Keep the pilot, recommendation, actual Betaflight input and coaching state
// together. A replay must not re-run a controller or use the latest settings.
export function record(f, input, coach, pilot = input, recommended = null, help = null) {
  const { hint, score, laps, stage, warning, progress, roll, pull, gates, target, turn } = coach;
  const sample = { f, input, hint, score, pilot, recommended, help };
  if (laps !== undefined) return { ...sample, laps, progress: laps / 2, cruise: coach.cruise };
  return {
    ...sample,
    stage,
    warning,
    progress,
    roll,
    pull,
    gates,
    target,
    turn: turn ?? 0,
    axis: coach.axis,
    failed: !!coach.failed,
  };
}

// Trace a measured deviation back to a preceding stick movement. Only report
// an input if it is sustained, recent and (for height) in the right direction.
function onset(samples, start, dt, axis, sign) {
  let first = start,
    held = 0;
  for (let i = start; i > 0 && (start - i) * dt <= 0.55; --i) {
    const { input, recommended } = samples[i];
    if (!recommended || !input) break;
    const delta = input[axis] - recommended[axis];
    if ((sign ? sign * delta : Math.abs(delta)) > (axis === 2 ? 0.035 : 0.14)) {
      held += dt;
      if (held >= 0.04) first = i;
    } else {
      if (held >= 0.04) break;
      held = 0;
    }
  }
  return first;
}

function orbitIncident(samples, dt, tilt) {
  const active = [];
  let best = null;
  const scored = samples.some((s) => s.score > 0);
  let reachedHeight = false;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    // Include the frame that breaks a lap, even though its score is reset.
    // A normal climb through the first metres is not an altitude loss.
    reachedHeight ||= s.f.pose[1] >= 1.95 || (s.f.pose[1] > 0.5 && s.f.pose[8] < -0.6);
    if (scored ? !s.score && !samples[i - 1]?.score : !reachedHeight) {
      active.length = 0;
      continue;
    }
    const m = metrics(s.f, tilt);
    const errors = orbitErrors(m);
    for (let k = 0; k < 4; k++) {
      const magnitude = Math.abs(errors[k]);
      if ((k >= 2 && !(s.cruise || samples[i - 1]?.cruise)) || magnitude < (k === 0 ? 0.5 : 1)) {
        active[k] = null;
        continue;
      }
      const event = (active[k] ??= { start: i, peak: i, magnitude: 0 });
      if (magnitude > event.magnitude) {
        event.magnitude = magnitude;
        event.peak = i;
      }
      const duration = (i + 1 - event.start) * dt;
      if (duration < 0.05 && magnitude < 2) continue;
      const weight = event.magnitude * (1 + 0.2 * Math.min(duration, 1.5));
      if (!best || weight > best.weight) best = { ...event, weight, k };
    }
  }
  if (!best) return null;
  const { start, peak, k } = best;
  const m = metrics(samples[peak].f, tilt);
  const axis = [2, 1, Math.abs(m.dx) > Math.abs(m.y) ? 3 : 1, 0][k];
  const index = onset(samples, start, dt, axis, k === 0 ? Math.sign(m.h - 2) : 0);
  let title, advice;
  if (k === 0) {
    title = "Height " + m.h.toFixed(2) + " m instead of 2 m";
    if (m.h > 2) advice = "Ease off throttle a little earlier.";
    else if (m.peak > 0.95 || m.up[1] < 0.65) advice = "Reduce bank to stop the descent.";
    else advice = "Add thrust before the height starts to drop.";
    if (index < start) title = "Throttle " + Math.round(samples[index].input[2] * 100) + "% → " + title.toLowerCase();
  } else if (k === 1) {
    title = "Radius " + m.r.toFixed(1) + " m instead of 5 m";
    advice = m.r > 5 ? "Lean toward the pole earlier." : "Lean less toward the pole.";
  } else if (k === 2) {
    title = "Marker " + Math.round(m.aim) + "° off center";
    advice = axis === 3 ? (m.dx >= 0 ? "Yaw right." : "Yaw left.") : m.y > 0 ? "Raise the nose." : "Lower the nose.";
  } else {
    title = "Speed " + m.speed.toFixed(1) + " m/s instead of 4 m/s";
    advice = m.speed < 4 ? "Bank further right." : "Bank less to the right.";
  }
  return { index, peak, title, advice };
}

export function incident(samples, dt, tilt = 18) {
  if (samples[0]?.laps !== undefined) return orbitIncident(samples, dt, tilt);
  const scored = samples.some((s) => s.stage ?? s.score > 0);
  let start = 0,
    best = null;
  for (const [i, s] of samples.entries()) {
    if (!s.warning || (!s.failed && scored && !(s.stage ?? s.score))) {
      start = i + 1;
      continue;
    }
    if (s.hint !== samples[start].hint) start = i;
    const duration = (i + 1 - start) * dt;
    // A collision or invalid rotation always outweighs a long approach.
    if (!s.failed && duration < 0.08) continue;
    const weight = s.failed ? 10 : 1 + Math.min(duration, 1) + Math.abs(s.f?.pose[8] ?? 0) * 0.2;
    if (best && best.weight >= weight) continue;
    const index = s.axis == null ? start : onset(samples, start, dt, s.axis, 0);
    best = { index, peak: i, weight, title: s.hint, advice: "" };
  }
  return best;
}

export function findCorrection(samples, dt, tilt) {
  return incident(samples, dt, tilt)?.index ?? -1;
}

export function telemetry(samples, dt, tilt, course = "orbit", profile = preset(), mode = "manual", quad = "") {
  const orbit = course === "orbit";
  const extra = orbit
    ? "radius_m,tangent_m_s,aim_deg,battery_v,motor_max,laps"
    : "battery_v,motor_max,roll_deg,pitch_back_deg,heading_change_deg,passes,stage,progress,trick";
  const channels = ["roll", "pitch", "throttle", "yaw"];
  const training = ["pilot", "target", "assist"].flatMap((prefix) => channels.map((ch) => prefix + "_" + ch));
  const rates = ["roll", "pitch", "yaw"].flatMap((ch) => [ch + "_rc_rate", ch + "_srate", ch + "_expo"]);
  const rows = [
    "t_s,x_m,height_m,z_m,qx,qy,qz,qw,vx,vy,vz,roll,pitch,throttle,yaw,camera_deg," +
      extra +
      "," +
      [...training, "mode", "rates_type", ...rates, "quad", "score", "hint"].join(","),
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
    fields.push(
      ...(mode === "demo" ? ["", "", "", ""] : (s.pilot ?? input)),
      ...(s.recommended ?? ["", "", "", ""]),
      ...(s.help ?? [0, 0, 0, 0]),
      mode,
      rateTypes[profile.type].name,
      ...profile.axes.flat(),
      '"' + quad.replaceAll('"', '""') + '"',
      score,
    );
    rows.push(
      fields.map((v) => (typeof v === "number" ? v.toFixed(5) : v)).join(",") + ',"' + hint.replaceAll('"', '""') + '"',
    );
  });
  return rows.join("\r\n") + "\r\n";
}
