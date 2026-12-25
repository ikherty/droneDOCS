// SPDX-License-Identifier: GPL-3.0-or-later
import { orbitTarget, runway } from "./acro-pilot.js";
import { gate } from "./fields.js";
import { lessons } from "./lessons.js";
import { mapReference } from "./rates.js";
import { clamp, metrics } from "./trainer.js";

// The pilot owns the selected channels. Remaining channels interpolate
// independently between raw stick values and the instructor's commands.
export function assistance(manual, strength) {
  return manual.map((own) => (own ? 0 : clamp(strength, 0, 1)));
}
export function mix(pilot, recommended, help) {
  return pilot.map((raw, i) => (help[i] === 1 ? recommended[i] : raw + help[i] * (recommended[i] - raw)));
}

// The next exercise starts at the lower level. Never change stick authority
// mid-flight or while scrubbing a replay.
export function nextHelp(strength, completed, score) {
  return completed && Math.round(score) >= 80 ? Math.max(0, strength - 0.25) : strength;
}

// Demo, stick targets and partial assistance all follow the same state-based
// guidance. Sample once before the physics step, including during a late entry.
// `gas` is the quad's hover throttle relative to the Freestyler 5" the
// commands were tuned on. Thrust grows roughly with the square of motor speed,
// so a linear scale keeps the same thrust-to-weight at each step.
export class FlightGuide {
  constructor(id, profile, help = [0, 0, 0, 0], gas = 1) {
    this.help = help;
    this.id = id;
    this.profile = profile;
    this.gas = gas;
  }
  speed = 0;
  accelerate = false;
  committed = false;
  pop = false;
  direction = 1;
  lastRoll = 0;
  boost = 0;
  lastSpeed = 0;

  suggest(f, coach, pilot, dt) {
    // Stick movement on a fully delegated axis must not steer the instructor.
    const intent = pilot.map((v, i) => v * (1 - this.help[i]));
    if (this.gas !== 1) intent[2] /= this.gas;
    const out = mapReference(this.reference(f, coach, intent, dt), this.profile);
    out[2] = clamp(out[2] * this.gas, 0, 1);
    return out;
  }
  reference(f, c, pilot, dt) {
    const { id } = this;
    const { h, vy, vz, speed, right, up } = metrics(f);
    const s = -f.pose[2];
    if (id === "orbit") {
      if (h < 0.35) this.speed = 0;
      else if (this.speed > 0 || h > 1.8 || speed > 1)
        this.speed = clamp(Math.max(this.speed, speed) + (dt * 4) / 3, 0, 4);
      return orbitTarget(f, this.speed);
    }
    const height = lessons[id].entry;
    // The high Split-S entry allows a longer climb on the runway.
    this.accelerate ||= h >= height * (id === "split" ? 0.8 : 0.9) && vy >= -1.5;
    // A quad with more drag than the 5" levels off below the entry speed.
    // Only then lean further, so the reference flight stays as tuned.
    const forward = -vz,
      gain = (forward - this.lastSpeed) / dt;
    this.lastSpeed = forward;
    const entrySpeed = id === "split" ? 4.25 : 3.4;
    if (
      id !== "powerloop" &&
      this.accelerate &&
      Math.abs(h - height) < 0.6 &&
      Math.abs(gain) < 0.4 &&
      forward < entrySpeed
    )
      this.boost = clamp(this.boost + dt * 8 * (entrySpeed - forward), 0, 25);
    const approach = () => runway(id, f, false, this.accelerate, this.boost);
    const exit = () => runway(id, f, true, true);
    if (id === "powerloop") {
      if (c.stage === 3 || c.pull >= 345) return exit();
      if (c.stage === 0 || (s < gate.distance + 4.8 && c.pull < 12)) return approach();
      // If the learner controls Pitch and is late, do not boost indefinitely
      // while flying away from the gate. Maintain the approach altitude.
      if (c.pull < 5 && s > gate.distance + 5.25 && pilot[1] > -0.1) return [0, -0.46, approach()[2], 0];
      if (c.pull < 86) return [0, -0.46, 0.5, 0];
      if (c.pull < 141) return [0, -0.46, 0.26, 0];
      if (c.pull < 261) return [0, -0.43, 0.04, 0];
      // A smaller loop leaves less height for the dive. Add thrust once the
      // predicted height runs out; the 5" never gets this low here.
      const low = 2.2 - (h + 0.35 * vy);
      return [0, -0.46, low > 0 ? clamp(0.31 + 0.12 * low, 0.31, 0.7) : 0.31, 0];
    }
    const rolling = (c.roll - this.lastRoll) / dt;
    this.lastRoll = c.roll;
    const split = id === "split";
    const bank = (Math.atan2(-right[1], up[1]) * 180) / Math.PI;
    const rotating = c.stage > 0 || c.startingRoll;
    const ready =
      Math.abs(h - height) < 0.35 &&
      Math.abs(vy) < 0.7 &&
      -vz > (split ? 4.05 : 3.2) &&
      s >= (split ? 5.5 : 3.4) &&
      Math.abs(bank) < 15;
    if (!this.committed && !rotating && !this.pop && !ready) return approach();
    // When the pilot owns Roll but not thrust, their first deliberate
    // deflection is the cue for the pop. Boosting on a timer spends the
    // height buffer before a late learner starts to roll.
    const followRoll = this.help[0] === 0 && this.help[2] > 0;
    if (!rotating && !this.committed && !split && !followRoll) {
      this.pop = true;
      if (vy < 1.8 && h < height + 0.25) return [0, 0, 0.41, 0];
    }
    this.committed = true;
    if (c.direction) this.direction = c.direction;
    else if (Math.abs(pilot[0]) > 0.15) this.direction = Math.sign(pilot[0]);
    const dir = this.direction;
    // A recommendation can persist while waiting for the learner. Avoid
    // cutting thrust on a level quad when the learner has not started yet.
    if (!c.stage && Math.abs(bank) < 12 && Math.abs(pilot[0]) < 0.12 && rolling < 60) {
      return [dir * (split ? 0.91 : 0.9), 0, approach()[2], 0];
    }
    if (!split) {
      if (c.roll >= 352) return exit();
      let gas = 0.015;
      if (
        followRoll &&
        !c.stage &&
        c.roll < 42 &&
        Math.abs(pilot[0]) > 0.25 &&
        vy < 2.9 - 1.6 * (h - height) - c.roll / 55
      )
        gas = 0.56;
      // Recover thrust as the frame returns upright if a slow roll has
      // already consumed the buffer above the runway.
      if (c.roll >= 313 && h + 0.18 * vy < height - 0.28)
        gas = clamp(0.23 + 0.14 * (height - h - 0.23 * vy), 0.015, 0.5);
      return [dir * 0.9, 0, gas, 0];
    }
    if (c.pull >= 148) return exit();
    // Allow the remaining momentum to finish the half roll. A slower
    // personal profile may need a little more stick before starting Pitch.
    if (c.stage < 3 && c.pull < 5 && c.roll < 175) {
      if (c.roll + Math.max(0, rolling) * 0.024 < 179) return [dir * 0.91, 0, 0.03, 0];
      return [0, 0, 0.04, 0];
    }
    const gas = c.pull < 45 ? 0.055 : c.pull < 95 ? 0.345 : 0.405;
    const level = Math.abs(c.roll - 180) > 3 ? dir * clamp((180 - c.roll) / 60, -0.35, 0.35) : 0;
    return [level, -0.55, gas, 0];
  }
}
