// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { createPhysics, DT, zero } from "../docs/public/orbit/physics.js";
import { demo } from "./pilot.mjs";
import { Coach, metrics } from "../docs/public/orbit/trainer.js";
import { AcroCoach, rotationStep } from "../docs/public/orbit/acro-coach.js";
import { record, telemetry, incident } from "../docs/public/orbit/replay.js";
import { FlightGuide, assistance, mix, nextHelp } from "../docs/public/orbit/guidance.js";
import { degrees, preset, validRates, stickFor, mapReference, rateTypes } from "../docs/public/orbit/rates.js";

test("the largest altitude loss points back to the stick change and costs points even after recovery", async () => {
  const sim = await createPhysics();
  let prev = 100;
  for (const ticks of [0, 15, 25, 40]) {
    let f = sim.reset();
    const coach = new Coach(),
      samples = [];
    for (let i = 0; i < 2400 && coach.laps < 2; i++) {
      const target = demo("orbit", f, i * DT),
        pilot = target.slice();
      if (i >= 1000 && i < 1000 + ticks) pilot[2] = 0.1;
      f = sim.step(pilot, true);
      coach.update(metrics(f), DT, pilot, target);
      samples.push(record(f, pilot, coach, pilot, target));
    }
    const error = incident(samples, DT);
    assert.equal(coach.laps, 2);
    assert.ok(coach.score < prev);
    prev = coach.score;
    if (!ticks) {
      assert.equal(error, null);
      assert.ok(coach.score > 90);
      continue;
    }
    assert.equal(error.index, 1000);
    assert.ok(error.peak > 1000 + ticks);
    assert.match(error.title, /Throttle 10%/);
    assert.ok(samples.slice(1000, 1015).some((s) => s.hint.startsWith("Throttle +")));
    assert.ok(!samples[1002 + ticks].hint.startsWith("Throttle +"));
    if (ticks === 40) assert.ok(coach.score < 80);
  }
});

test("exit failure takes priority over a long minor warning and invalidates recovery credit", () => {
  const coach = new AcroCoach("roll");
  coach.scores.fill(95);
  const samples = Array.from({ length: 200 }, () => ({ stage: 1, warning: true, hint: "Throttle −", score: 90 }));
  coach.stage = 3;
  coach.fail("Over-rotated");
  samples.push(record({ pose: [0, 1, 0, 0, 0, 0, 1, 0, 0, 0] }, zero, coach));
  const result = incident(samples, DT);
  assert.equal(result.index, 200);
  assert.equal(coach.scores[3], 0);
});

test("five Betaflight curve types invert to the same setpoint for each axis", () => {
  for (const type of rateTypes.keys()) {
    const p = preset(type);
    p.axes[0][2] = 35;
    p.axes[1][2] = 60;
    p.axes[2][2] = 10;
    assert.ok(validRates(p));
    for (const axis of [0, 1, 2]) {
      for (const x of [-1, -0.75, -0.2, 0, 0.2, 0.7, 1])
        assert.ok(Math.abs(stickFor(p, axis, degrees(p, axis, x)) - x) < 0.0001);
      const out = mapReference([0.3, -0.35, 0.44, -0.5], p);
      assert.equal(out[2], 0.44);
      const ch = axis === 2 ? 3 : axis;
      assert.ok(Math.abs(degrees(p, axis, out[ch]) - degrees(preset(), axis, [0.3, -0.35, -0.5][axis])) < 0.03);
    }
  }
  assert.equal(degrees(preset(), 0, 0.5), 185);
  assert.equal(Math.round(degrees(preset(0), 0, 1)), 667);
  for (const row of [
    [7, 6, 0],
    [0, 20, 0],
    [8, 350, 2],
    [8, 55, 120],
    [NaN, 30, 0],
    [9.5, 50, 0],
  ]) {
    const p = preset();
    p.axes[0] = row;
    assert.equal(validRates(p), false);
  }
  for (const p of [null, {}, [], { type: 3, axes: [] }, { type: 9 }, { type: "3" }]) assert.equal(validRates(p), false);
});

test("setting rates changes the actual Betaflight roll rate and restores defaults without changing pitch or throttle", async () => {
  const sim = await createPhysics();
  const fast = preset();
  fast.axes[0] = [15, 96, 10];
  async function turn(p, ch) {
    let f = sim.reset("roll", p);
    const u = [0, 0, 0.245, 0];
    for (let i = 0; i < 70; i++) f = sim.step(i < 5 ? zero : u, true);
    const height = f.pose[1];
    let angle = 0;
    u[ch] = 0.5;
    for (let i = 0; i < 30; i++) {
      const b = f;
      f = sim.step(u, true);
      assert.ok(f.armed && f.acro);
      const step = rotationStep(b.pose, f.pose);
      angle += Math.abs(ch === 0 ? step.roll : step.pull);
    }
    return { angle, height };
  }
  const a = await turn(preset(), 0),
    b = await turn(fast, 0),
    c = await turn(fast, 1),
    kept = await turn(null, 0),
    d = await turn(preset(), 0);
  assert.ok(b.angle > a.angle * 1.3);
  assert.ok(Math.abs(b.height - a.height) < 0.05);
  assert.ok(Math.abs(c.angle - a.angle) < 3 && Math.abs(kept.angle - b.angle) < 1 && Math.abs(d.angle - a.angle) < 1);
  assert.throws(() => sim.reset("roll", { type: 99 }), /rate values/);
});

test("assistance only blends unselected channels and never promotes a failed or low-scoring run", () => {
  const raw = [-0.8, 0.2, 0.45, 0.1],
    target = [0.6, 0.8, 0.8, -0.7];
  const own = [true, false, true, false];
  assert.deepEqual(mix(raw, target, assistance(own, 0)), raw);
  assert.deepEqual(mix(raw, target, assistance(own, 1)), [-0.8, 0.8, 0.45, -0.7]);
  const mid = mix(raw, target, assistance(own, 0.5));
  assert.equal(mid[0], raw[0]);
  assert.equal(mid[1], 0.5);
  assert.equal(mid[2], raw[2]);
  assert.ok(Math.abs(mid[3] + 0.3) < 1e-6);
  assert.equal(nextHelp(1, false, 100), 1);
  assert.equal(nextHelp(0.75, true, 79), 0.75);
  assert.equal(nextHelp(0.75, true, 80), 0.5);
  assert.equal(nextHelp(0.1, true, 90), 0);
});

test("the instructor flies each Acro exercise with one human channel, including opposite rolls", async () => {
  const sim = await createPhysics();
  for (const id of ["orbit", "roll", "split", "powerloop"]) {
    for (const axis of [0, 1, 2, 3]) {
      const coach = id === "orbit" ? new Coach() : new AcroCoach(id);

      let f = sim.reset(id);
      const weights = assistance(
        [0, 1, 2, 3].map((ch) => ch === axis),
        1,
      );
      const guide = new FlightGuide(id, preset(), weights);
      for (let i = 0; i < 2450 && !coach.failed && !coach.completed && !(coach.laps >= 2); i++) {
        const pilot = demo(id, f, i * DT);
        if (axis === 0 && Math.abs(pilot[0]) > 0.85) pilot[0] *= -1;
        const target = i < 1 ? zero : guide.suggest(f, coach, pilot, DT);
        const u = mix(pilot, target, weights);
        assert.equal(u[axis], pilot[axis]);
        f = sim.step(u, true);
        assert.ok(f.acro && f.armed && !f.crashed);
        if (id === "orbit") coach.update(metrics(f), DT, u, target);
        else coach.update(f, u, DT, target);
      }
      assert.ok(
        (coach.completed || coach.laps === 2) && coach.score > 85,
        id + " / " + axis + " " + coach.failed + " score " + coach.score,
      );
      if (axis === 0 && (id === "split" || id === "roll")) assert.equal(coach.direction, -1);
    }
  }
});

test("a late start is not mistaken for a roll or gate crossing and CSV separates all three stick positions", async () => {
  const sim = await createPhysics();
  const p = preset(0);
  const coach = new AcroCoach("split"),
    g = new FlightGuide("split", p);
  let f = sim.reset("split", p);
  for (let i = 0; i < 550; i++) {
    const u = g.suggest(f, coach, zero, DT);
    assert.ok(Math.abs(u[0]) < 0.05 && u[2] > 0.3);
    f = sim.step(zero, true);
    coach.update(f, zero, DT);
  }
  const raw = [0, 0, 0.3, 0],
    target = [0.4, 0, 0.6, 0],
    help = [0.5, 1, 0, 1];
  const sample = record(f, mix(raw, target, help), coach, raw, target, help);
  const [header, line] = telemetry([sample], DT, 18, "split", p, "practice")
    .trim()
    .split("\r\n")
    .map((row) => row.split(","));
  assert.equal(header.length, line.length);
  const value = (name) => +line[header.indexOf(name)];
  assert.equal(value("pilot_roll"), 0);
  assert.equal(value("target_roll"), 0.4);
  assert.equal(value("roll"), 0.2);
  assert.equal(value("assist_roll"), 0.5);
  assert.equal(line[header.indexOf("rates_type")], "Betaflight");
});

test("demo uses the same guide on the five rate types with no pilot override on assisted axes", async () => {
  const sim = await createPhysics();
  const high = {
    type: 3,
    axes: [
      [12, 90, 35],
      [15, 85, 40],
      [11, 54, 30],
    ],
  };
  for (const p of [...rateTypes.map((_, i) => preset(i)), high]) {
    for (const id of ["orbit", "roll", "split", "powerloop"]) {
      const c = id === "orbit" ? new Coach() : new AcroCoach(id);
      const guide = new FlightGuide(id, p, [1, 1, 1, 1]);
      let f = sim.reset(id, p);
      for (let i = 0; i < 2300 && !c.failed && !c.completed && !(c.laps >= 2); i++) {
        const target = guide.suggest(f, c, [-1, 1, 0, 1], DT);
        const u = i === 0 ? zero : target;
        f = sim.step(u, true);
        assert.ok(f.armed && f.acro && !f.crashed);
        if (id === "orbit") c.update(metrics(f), DT, u, target);
        else c.update(f, u, DT, target);
      }
      assert.ok(c.completed || c.laps === 2, id + " / " + p.type + " " + c.failed);
      assert.ok(c.score > 90, id + " / " + p.type + " " + c.score);
      if (id === "roll" || id === "split") assert.equal(c.direction, 1);
    }
  }
});

test("the guide levels a banked approach and never commands a throttle boost when inverted on orbit", () => {
  function frame(bank) {
    const a = (bank * Math.PI) / 360;
    return { pose: [0, 3.8, -2, 0, 0, -Math.sin(a), Math.cos(a), 0, 0, -3] };
  }
  const coach = new AcroCoach("roll"),
    guide = new FlightGuide("roll", preset());
  const pilot = [0.35, 0, 0.2, 0];
  for (let bank = 0; bank <= 40; bank++) {
    coach.update(frame(bank), pilot, DT);
    const [roll, , gas] = guide.suggest(frame(bank), coach, pilot, DT);
    assert.ok(roll <= 0 && gas > 0.18);
    assert.ok(!coach.startingRoll && !coach.stage);
  }
  const orbit = new FlightGuide("orbit", preset());
  const upsideDown = frame(170);
  upsideDown.pose[1] = 0.95;
  upsideDown.pose[8] = -3;
  const [roll, , gas] = orbit.suggest(upsideDown, new Coach(), zero, DT);
  assert.ok(roll < 0 && gas < 0.03);
});

test("stopping an ordinary climb before orbit entry is not scored as a loss of height", () => {
  const samples = Array.from({ length: 115 }, (_, i) => ({
    f: { pose: [0, (1.7 * i) / 115, 0, 0, 0, 0, 1, 0, 1, 0] },
    input: zero,
    laps: 0,
    score: 0,
  }));
  assert.equal(incident(samples, DT), null);
});
