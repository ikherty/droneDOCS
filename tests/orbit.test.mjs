// SPDX-License-Identifier: GPL-3.0-or-later
// Run the full suite with npm test.
import test from "node:test";
import assert from "node:assert/strict";
import { createPhysics, DT, zero } from "../docs/public/orbit/physics.js";
import { demo } from "../docs/public/orbit/acro-pilot.js";
import { Coach, cue, metrics } from "../docs/public/orbit/trainer.js";
import { normalize, validProfile } from "../docs/public/orbit/radio.js";
import { findCorrection, telemetry } from "../docs/public/orbit/replay.js";

const onTarget = metrics({ pose: [0, 2, 0, 0, 0, 0, 1, 4, 0, 0], peak: 0.35 }, 0);

test("predict the descent and avoid asking for unavailable thrust", () => {
  assert.equal(cue(onTarget), "Держи темп");
  const sinking = { ...onTarget, vy: -1 };
  assert.match(cue(sinking), /Газ \+/);
  assert.match(cue({ ...sinking, peak: 0.98 }), /Уменьши наклон/);
  assert.match(cue({ ...onTarget, vy: 1 }), /Газ −/);
  assert.match(cue({ ...onTarget, speed: 0 }), /крен вправо/);
  assert.match(cue({ ...onTarget, aim: 30, dx: -2 }), /влево/);
  assert.match(cue({ ...onTarget, aim: 12, y: 1 }), /подними нос/);
  assert.ok(Math.abs(metrics({ pose: [0, 2, 0, 0, 0, 0, 1, 4, 0, 0] }, 18).aim - 18) < 0.001);
});

test("orbit angle wraps across north, backwards motion subtracts and leaving the ring resets", () => {
  const coach = new Coach();
  const turn = (i) => coach.update({ ...onTarget, nx: Math.sin(0.008 * i), nz: Math.cos(0.008 * i) }, DT);
  for (let i = 0; i < 800; i++) turn(i);
  assert.ok(coach.laps > 1 && coach.laps < 1.02);
  assert.equal(coach.score, 100);
  for (let i = 798; i > 400; i--) turn(i);
  assert.ok(coach.laps < 0.52 && coach.laps > 0.5);
  coach.update({ ...onTarget, r: 7.1 }, DT);
  assert.equal(coach.laps, 0);
  assert.equal(coach.score, 0);
  coach.update({ ...onTarget, speed: 0 }, DT);
  assert.equal(coach.time, 0);
});

test("only sustained deviations replace a cue", () => {
  const coach = new Coach();
  coach.update(onTarget, DT);
  const high = { ...onTarget, h: 2.6 };
  for (let i = 0; i < 10; i++) coach.update(high, DT);
  assert.equal(coach.hint, "Держи темп");
  for (let i = 0; i < 5; i++) coach.update(high, DT);
  assert.match(coach.hint, /Газ −/);
});

test("USB mappings accept inverted asymmetric travel and reject invalid stored profiles", () => {
  const profile = [
    { index: 3, center: 0.12, high: 0.91, low: -0.7 },
    { index: 1, center: -0.02, high: -0.77, low: 0.85 },
    { index: 0, center: 0.01, high: -1, low: 0.86 },
    { index: 4, center: -0.07, high: -0.87, low: 0.94 },
  ];
  const raw = [0.86, -0.02, 0.04, 0.12, -0.07];
  assert.ok(validProfile(profile, raw));
  assert.deepEqual(normalize(raw, profile), [0, 0, 0, 0]);
  assert.deepEqual(normalize([-1, 0.85, 0, 1, -1], profile), [1, -1, 1, 1]);
  assert.deepEqual(normalize([-0.07, -0.77, 0, -0.7, 0.94], profile), [-1, 1, 0.5, -1]);
  assert.equal(validProfile(profile, raw.slice(0, 4)), false);
  assert.equal(validProfile([...profile.slice(0, 3), profile[0]], raw), false);
  assert.equal(validProfile([{ ...profile[0], high: NaN }, ...profile.slice(1)], raw), false);
});

test("radio throttle preserves fine changes through centre, even on an inverted asymmetric axis", () => {
  const profile = [0, 1, 2, 3].map((index) => ({ index, center: 0, low: -1, high: 1 }));
  profile[2] = { index: 2, center: 0.1, low: 0.9, high: -0.5 };
  for (const [raw, expected] of [
    [0.207, 0.495],
    [0.2, 0.5],
    [0.193, 0.505],
    [0.55, 0.25],
    [-0.15, 0.75],
    [1, 0],
    [-1, 1],
  ]) {
    const [roll, pitch, gas, yaw] = normalize([0.01, -0.01, raw, 0.015], profile);
    assert.ok(Math.abs(gas - expected) < 1e-8, "stick " + raw + " gave " + gas);
    assert.deepEqual([roll, pitch, yaw], [0, 0, 0]);
  }
});

test("real Betaflight refuses high throttle, arms after reset and responds to Acro inputs", async () => {
  const sim = await createPhysics();
  sim.reset();
  for (let i = 0; i < 100; i++) assert.equal(sim.step([0, 0, 0.7, 0], true).armed, false);
  assert.match(sim.reason(), /THROTTLE/);
  for (const axis of [0, 1, 3]) {
    const initial = sim.reset();
    assert.ok(initial.pose[1] < 0.1 && !initial.armed);
    let frame = sim.step(zero, true);
    for (let i = 0; i < 90; i++) {
      const input = [0, 0, 0.25, 0];
      if (i >= 50) input[axis] = 0.17;
      frame = sim.step(input, true);
    }
    assert.ok(frame.armed && !frame.crashed && frame.pose[1] > 1);
    assert.ok(initial.pose[1] < 0.1, "replay frames must own their pose");
    if (axis === 0) assert.ok(frame.pose[7] > 0.25);
    if (axis === 1) assert.ok(frame.pose[9] < -0.25);
    if (axis === 3) assert.ok(metrics(frame).dx < -0.5);
  }
  sim.disarm();
  assert.equal(sim.step(zero, false).armed, false);
});

test("demo flies two scored laps through the shipped Wasm module and exports the flight", async () => {
  const sim = await createPhysics();
  const coach = new Coach(),
    samples = [];
  let f = sim.reset();
  assert.ok(f.acro);
  for (let i = 1; i <= 2400 && coach.laps < 2; i++) {
    const input = demo("orbit", f, i * DT);
    f = sim.step(input, true);
    assert.ok(f.acro);
    assert.ok(f.armed && !f.crashed);
    const m = metrics(f);
    coach.update(m, DT);
    if (i >= 800) {
      assert.ok(Math.abs(m.r - 5) < 0.2 && Math.abs(m.h - 2) < 0.15);
      assert.ok(Math.abs(m.speed - 4) < 0.2 && m.aim < 6);
    }
    samples.push({ f, input, score: coach.score, laps: coach.laps, hint: coach.hint });
  }
  assert.equal(coach.laps, 2);
  assert.ok(coach.score > 90);
  const focus = findCorrection(samples, DT);
  assert.ok(focus > 0 && samples[focus].score > 0);
  const csv = telemetry(samples, DT, 18).trim().split("\r\n");
  assert.equal(csv.length, samples.length + 1);
  assert.equal(csv[1].split(",").length, csv[0].split(",").length);
  sim.disarm();
});
