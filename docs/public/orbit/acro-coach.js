// SPDX-License-Identifier: GPL-3.0-or-later
import { axes, clamp } from "./trainer.js";
import { gate } from "./fields.js";
import { lessons } from "./lessons.js";

const deg = 180 / Math.PI;
// A bank to correct lateral drift is still part of the approach. Start the
// scored rotation only as the craft nears knife-edge, before inversion.
const entryBank = 70;
const quality = (error, tolerance) => 100 / (1 + (error / tolerance) ** 2);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Rotation in *body* axes between samples. Projecting the shortest quaternion
// increment avoids the Euler discontinuities at a vertical dive and at ±180°.
export function rotationStep(previous, current) {
  const [, , , a, b, c, d] = previous;
  const [, , , i, j, k, w] = current;
  const x = d * i - a * w - b * k + c * j;
  const y = d * j - b * w - c * i + a * k;
  const z = d * k - c * w - a * j + b * i;
  const real = d * w + a * i + b * j + c * k;
  const size = Math.hypot(x, y, z);
  const factor = size > 1e-8 ? (2 * deg * Math.atan2(size, Math.abs(real)) * Math.sign(real)) / size : 0;
  return { roll: -z * factor, pull: x * factor };
}
function observe(frame) {
  const { pose } = frame;
  const [x, h, z, , , , , vx, vy, vz] = pose;
  const { forward, up, right } = axes(pose);
  const yaw = Math.atan2(forward[0], -forward[2]);
  return { pose, x, h, s: -z, vx, vy, vz, forward, up: up[1], yaw, bank: Math.atan2(-right[1], up[1]) * deg };
}
function crossing(a, b) {
  const wasBefore = a.s < gate.distance;
  const isBefore = b.s < gate.distance;
  if (wasBefore === isBefore) return null;
  const t = (gate.distance - a.s) / (b.s - a.s);
  const h = a.h + (b.h - a.h) * t,
    x = a.x + (b.x - a.x) * t;
  return {
    x,
    h,
    inbound: b.s > a.s,
    inside: Math.abs(x) < gate.halfWidth - 0.14 && h > 0.18 && h < gate.height - 0.14,
  };
}

export class AcroCoach {
  // `gas` scales throttle thresholds to the quad's hover point (1 = Freestyler 5").
  constructor(id, gas = 1) {
    this.id = id;
    this.gas = gas;
    this.target = lessons[id].entry;
  }
  scores = [0, 0, 0, 0];
  time = 0;
  stage = 0;
  progress = 0;
  roll = 0;
  pull = 0;
  gates = 0;
  stable = 0;
  direction = 0;
  startingRoll = false;
  maxDrift = 0;
  invertedThrust = 0;
  maxHeightError = 0;
  hint = "";
  warning = false;
  failed = "";
  completed = false;
  get score() {
    return this.scores.reduce((a, b) => a + b) / 4;
  }
  tip(message, warning = false, axis = null) {
    this.axis = axis;
    this.hint = message;
    this.warning = warning;
  }
  fail(message, axis = null) {
    this.failed = message;
    // Never retain full exit credit after a crash or a failed recovery.
    this.scores[3] = 0;
    this.tip(message, true, axis);
  }
  advance(stage) {
    this.stage = stage;
    this.stable = 0;
  }
  settle(ok, dt) {
    this.stable = ok ? this.stable + dt : 0;
    if (this.stable >= 0.35) {
      this.progress = 1;
      this.completed = true;
      this.tip("Exit is stable");
    }
  }
  update(frame, input, dt, recommendation) {
    this.targetGas = recommendation?.[2];
    if (this.completed || this.failed) return;
    const m = observe(frame);
    const p = this.previous;
    this.previous = m;
    if (!p) return;
    if (frame.crashed || ((this.stage || m.h > 0.25) && frame.impacts)) {
      return this.fail(
        this.id === "powerloop" && Math.abs(m.s - gate.distance) < 0.5
          ? "Gate strike. Stay in the middle of the opening and keep clearance over the top bar."
          : "Collision. Start the exit earlier and recover thrust.",
      );
    }
    if (this.stage && m.h < 0.2) return this.fail("Out of height. Exit the rotation earlier.");
    if (this.stage) {
      const delta = rotationStep(p.pose, m.pose);
      this.roll += delta.roll * this.direction;
      this.pull += delta.pull;
      this.time += dt;
      // High thrust while fully inverted can spoil a manoeuvre even when
      // the pilot recovers by the final sample. Ignore short transitions.
      if (m.up < -0.65 && input[2] > 0.25 * this.gas) this.invertedThrust += (input[2] / this.gas - 0.25) * dt;
      if (this.time > 12) {
        if (this.id === "roll" && this.stage === 3)
          return this.fail("Level out on the exit and hold the original heading and height.");
        return this.fail("The move took too long. Watch the demo and try it in one go.");
      }
    }
    if (this.id === "powerloop") return this.loop(p, m, input, dt);
    if (!this.stage) {
      const bank = Math.abs(m.bank);
      if (m.h <= 1.3 || Math.abs(m.forward[1]) > 0.8) this.level = null;
      else if (bank < 10) {
        // Bank is measured about the forward axis, even in a steep climb.
        this.level = m;
        this.sinceLevel = 0;
      } else if (this.level) this.sinceLevel += dt;
      this.roll = this.level ? bank : 0;
      if (this.level && bank >= entryBank) {
        this.direction = Math.sign(m.bank);
        // Use the last wings-level pose for a normal roll. After a long
        // banked approach, measure from the frame just before commitment.
        this.entry = this.sinceLevel > 1 ? p : this.level;
        this.advance(1);
      } else {
        // A small bank on the approach is a correction, not a cue to cut thrust.
        this.startingRoll =
          !!this.level &&
          bank > 35 &&
          (bank - Math.abs(p.bank)) / dt > 170 &&
          m.bank * input[0] > 0 &&
          Math.abs(m.h - this.target) < 1 &&
          -m.vz > 2;
        if (this.startingRoll)
          return this.tip(this.id === "roll" ? "Hold Roll in one direction" : "Roll · stop at 180°");
        const predicted = m.h + 0.32 * m.vy;
        if (m.up < 0.73) return this.tip("Level the quad before the entry", true);
        if (predicted < this.target - 0.5) return this.tip("Throttle + · climb to " + this.target + " m");
        if (predicted > this.target + 1) return this.tip("Throttle − · back down to " + this.target + " m", true);
        if (Math.hypot(m.vx, m.vz) < 2) return this.tip("Tip the nose forward and build speed");
        return this.tip(this.id === "roll" ? "Quick throttle pop · then Roll" : "Cut throttle · half roll");
      }
    }
    const turn = deg * Math.acos(clamp(Math.cos(m.yaw - this.entry.yaw)));
    this.turn = turn;
    if (this.id === "roll") this.barrel(m, input, turn, dt);
    else this.split(m, input, turn, dt);
  }
  barrel(m, input, turn, dt) {
    this.maxHeightError = Math.max(this.maxHeightError, Math.abs(m.h - this.entry.h));
    this.maxDrift = Math.max(this.maxDrift, deg * Math.acos(clamp(dot(m.forward, this.entry.forward))));
    if (this.stage === 1 && this.roll > 125 && this.roll < 235 && m.up < -0.65) this.advance(2);
    if (this.stage === 2 && this.roll > 305) this.advance(3);
    this.progress = clamp(this.roll / 360, 0, 0.96);
    const error = Math.abs(360 - this.roll);
    this.scores = [
      this.stage === 3 ? quality(error, 28) : 0,
      quality(Math.hypot(this.maxHeightError, this.entry.h - lessons.roll.entry), 1.35),
      quality(this.maxDrift, 25),
      this.stage === 3 ? quality(Math.hypot(m.h - this.entry.h, m.vy * 0.35), 1) : 0,
    ];
    this.scores[1] = Math.min(this.scores[1], quality(this.invertedThrust, 0.06));
    if (this.roll > 427) return this.fail("Over-rotated. Release Roll a little before the full turn.", 0);
    if (this.roll < 0 || (this.stage < 3 && this.time > 5))
      return this.fail("The roll did not close. Hold Roll in one direction back to the horizon.", 0);
    if (this.stage < 3) {
      if (m.up < -0.25 && input[2] > 0.18 * this.gas) return this.tip("Throttle − · no thrust while inverted", true, 2);
      if (this.roll > 265) return this.tip("Get ready to center Roll");
      return this.tip(this.direction > 0 ? "Roll · right for a full turn" : "Roll · left for a full turn");
    }
    const aligned = m.up > 0.82 && turn < 25 && error < 24;
    if (this.roll > 380) this.tip("Roll back a little", true, 0);
    else if (this.roll < 336) this.tip("Finish the Roll to the horizon");
    else if (!aligned) this.tip("Line up on the original heading", true);
    else if (m.vy < -1.5 && (this.targetGas == null || input[2] < this.targetGas - 0.025))
      this.tip("Throttle + · stop the descent", true, 2);
    else if (m.vy > 1.5 && (this.targetGas == null || input[2] > this.targetGas + 0.025))
      this.tip("Throttle − · stop the climb", true, 2);
    else this.tip("Hold heading and height");
    this.settle(aligned && Math.abs(m.vy) < 2, dt);
  }
  split(m, input, turn, dt) {
    if (this.stage === 1 && this.roll >= 145 && m.up < -0.65) {
      this.advance(2);
      this.pull = 0;
    }
    if (this.stage === 2 && m.forward[1] < -0.75 && this.pull > 40 && m.vy < -0.6) {
      this.advance(3);
      this.scores[0] = quality(this.roll - 180, 30);
    }
    if (this.stage === 3 && this.pull > 118 && m.up > 0.65 && turn > 135) this.advance(4);
    this.progress = clamp(Math.min(this.roll, 180) / 450 + this.pull / 300, 0, 0.96);
    if (this.roll > 245 || this.roll < 0) return this.fail("Stop Roll after the half roll. Then pull Pitch back.", 0);
    if (this.pull < -40 || this.pull > 235)
      return this.fail("After the half roll, pull Pitch back until you face the other way.", 1);
    if (this.stage === 1) return this.tip("Roll · stop at 180°");
    if (this.stage === 2) {
      if (input[2] > 0.3 * this.gas && this.pull < 25) return this.tip("Throttle − · don't power the dive", true, 2);
      return this.tip("Center Roll · pull Pitch back");
    }
    this.target = 4;
    if (this.stage === 3) {
      if (m.h + 0.3 * m.vy < 2.5) return this.tip("Nose up · pull out of the dive", true, 1);
      return this.tip("Keep pulling Pitch · add thrust on the exit");
    }
    const loss = this.entry.h - m.h;
    const exitSpeed = m.vz * Math.cos(this.entry.yaw) - m.vx * Math.sin(this.entry.yaw);
    this.scores[1] = Math.min(quality(loss - 5, 2.4), quality(this.invertedThrust, 0.06));
    this.scores[2] = quality(180 - turn, 22);
    this.scores[3] = quality(Math.hypot(m.h - 4, m.vy * 0.3), 1.6);
    const aligned = turn > 152 && m.up > 0.78 && Math.abs(this.roll - 180) < 35;
    if (!aligned) this.tip("Level the bank and hold the reverse heading", true);
    else if (m.vy < -2 && (this.targetGas == null || input[2] < this.targetGas - 0.025))
      this.tip("Throttle + · stop the descent", true, 2);
    else if (exitSpeed < 1) this.tip("Tip the nose · fly back");
    else this.tip("Hold the reverse heading");
    this.settle(aligned && exitSpeed > 1 && loss > 1 && Math.abs(m.vy) < 2.5, dt);
  }
  loop(p, m, input, dt) {
    const pass = crossing(p, m);
    const centering = () => quality(Math.hypot(pass.x, pass.h - 2), 1.25);
    if (!this.stage) {
      if (!pass?.inbound) {
        if (m.h + 0.3 * m.vy < 1.6) return this.tip("Throttle + · climb to 2 m");
        if (m.h + 0.3 * m.vy > 2.6) return this.tip("Throttle − · drop to the middle of the gate", true, 2);
        if (Math.abs(m.x) > 0.85)
          return this.tip(m.x > 0 ? "Drift left to the center" : "Drift right to the center", true);
        return this.tip("Build speed and fly through the gate");
      }
      if (!pass.inside || m.up < 0.65 || m.forward[2] > -0.5)
        return this.fail("Fly straight through the center of the gate.");
      this.advance(1);
      this.gates = 1;
      this.direction = 1;
      this.scores[0] = centering();
      this.apex = m.h;
      this.progress = 0.15;
      return this.tip("Fly on another 4–5 m");
    }
    this.maxDrift = Math.max(this.maxDrift, Math.abs(m.x));
    this.apex = Math.max(this.apex, m.h);
    this.inverted ||= this.pull > 120 && m.up < -0.55;
    this.dive ||= this.inverted && this.pull > 220 && m.forward[1] < -0.64 && m.vy < -0.5;
    if (this.pull < -65 || this.pull > 440)
      return this.fail("Fly a single loop. Pull Pitch back and stop at the horizon.", 1);
    if (pass && !pass.inbound) {
      if (this.stage !== 1 || pass.h < gate.height + gate.thickness + 0.15 || Math.abs(pass.x) > gate.halfWidth) {
        return this.fail("Pass over the top bar in line with the gate. Use more thrust early in the loop.");
      }
      // The upper crossing must be part of the pitch rotation. This rejects
      // an upright return over the gate followed by an unrelated backflip.
      if (this.pull < 85)
        return this.fail("Start pulling Pitch earlier. The top of the loop must pass over the gate.", 1);
      if (this.pull > 275 || m.up > 0.4)
        return this.fail("Spread the rotation so the top of the loop passes over the gate.", 1);
      this.advance(2);
    }
    if (pass?.inbound) {
      if (!pass.inside) return this.fail("Missed the return. Point the nose at the center of the opening earlier.");
      if (this.stage !== 2 || !this.inverted || !this.dive || this.pull < 300 || m.up < 0.65 || m.forward[2] > -0.5) {
        return this.fail("Fly a full loop back over the top and exit facing the gate.");
      }
      this.advance(3);
      this.gates = 2;
      this.scores[3] = centering();
    }
    this.progress = this.stage === 3 ? 0.96 : 0.15 + 0.73 * clamp(this.pull / 360, 0, 1);
    this.scores[1] = this.stage >= 2 ? Math.min(quality(this.apex - 8.5, 3), quality(this.invertedThrust, 0.06)) : 0;
    this.scores[2] = quality(Math.hypot(this.maxDrift, this.roll / 25), 1.5);
    if (this.stage === 3) {
      this.tip("Level out past the gate");
      return this.settle(m.up > 0.72 && m.forward[2] < -0.6 && Math.abs(m.vy) < 3 && m.vz < 0, dt);
    }
    if (this.stage === 1 && m.s < gate.distance + 4 && this.pull < 15) return this.tip("Fly straight a little longer");
    if (this.pull < 90) return this.tip("Throttle + · pull Pitch back smoothly");
    if (!this.dive && this.pull < 240)
      return this.tip("Throttle − · keep looping back", m.up < -0.45 && input[2] > 0.2 * this.gas, 2);
    if (this.pull < 308) return this.tip("Nose up · recover thrust");
    if (Math.abs(m.x) > 0.85) return this.tip(m.x > 0 ? "Drift left" : "Drift right", true);
    if (m.h + 0.3 * m.vy < 1.4) return this.tip("Throttle + · hold height", true, 2);
    if (m.h + 0.3 * m.vy > 3) return this.tip("Drop to the center of the gate", true, 2);
    this.tip("Fly through the opening again");
  }
}
