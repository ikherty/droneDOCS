// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { createPhysics, DT, zero } from "../docs/public/orbit/physics.js";
import { demo } from "../docs/public/orbit/acro-pilot.js";
import { AcroCoach, rotationStep } from "../docs/public/orbit/acro-coach.js";
import { axes } from "../docs/public/orbit/trainer.js";
import { gate } from "../docs/public/orbit/fields.js";
import { record, findCorrection, telemetry } from "../docs/public/orbit/replay.js";

test("all four courses keep bank when roll is released in manual Acro", async () => {
  const sim = await createPhysics();
  for (const id of ["orbit", "roll", "split", "powerloop"]) {
    let f = sim.reset(id);
    let bank;
    for (let i = 0; i < 185; i++) {
      f = sim.step(i < 5 ? zero : [i >= 65 && i < 85 ? 0.33 : 0, 0, 0.24, 0], true);
      assert.ok(f.acro && f.armed && !f.crashed);
      if (i === 105) bank = axes(f.pose).up[0];
    }
    assert.ok(bank > 0.25 && Math.abs(axes(f.pose).up[0] - bank) < 0.03, id);
  }
});

function fly(sim, id, direction = 1) {
  const coach = new AcroCoach(id);
  const samples = [];
  let f = sim.reset(id);
  for (let i = 0; i < 1200 && !coach.completed && !coach.failed; i++) {
    const input = demo(id, f, i * DT);
    if (Math.abs(input[0]) > 0.85) input[0] *= direction;
    f = sim.step(input, true);
    assert.ok(f.armed && f.acro && !f.crashed, id + " at " + i);
    coach.update(f, input, DT);
    samples.push(record(f, input, coach));
  }
  assert.equal(coach.failed, "");
  assert.ok(coach.completed);
  assert.equal(coach.progress, 1);
  assert.ok(coach.score > 90);
  assert.ok(coach.scores.every((value) => value > 75 && value <= 100));
  assert.equal(samples[0].progress, 0);
  assert.equal(samples[0].stage, 0);
  assert.ok(
    samples.slice(-35, -1).every((s) => s.progress < 1),
    "wait for a stable exit",
  );
  return { coach, samples };
}

test("Acro demos fly the actual Wasm quad through both roll directions and recover", async () => {
  const sim = await createPhysics();
  for (const direction of [1, -1]) {
    const { coach: roll, samples } = fly(sim, "roll", direction);
    assert.equal(roll.direction, direction);
    assert.deepEqual([...new Set(samples.map((s) => s.stage))], [0, 1, 2, 3]);
    assert.ok(Math.abs(roll.roll - 360) < 4);
    assert.ok(roll.maxHeightError < 0.7 && roll.maxDrift < 5);
    const { coach: split, samples: track } = fly(sim, "split", direction);
    assert.equal(split.direction, direction);
    assert.deepEqual([...new Set(track.map((s) => s.stage))], [0, 1, 2, 3, 4]);
    assert.ok(Math.abs(split.roll - 180) < 5 && split.turn > 170);
    assert.ok(split.pull > 135 && split.pull < 200);
    assert.ok(track.find((s) => s.stage === 1).f.pose[1] > 8);
    assert.ok(Math.abs(track.at(-1).f.pose[1] - 4) < 0.65);
    assert.ok(track.at(-1).f.pose[9] > 1);
  }
});

test("powerloop crosses inside, above, then inside again. Replay and CSV preserve all three stages", async () => {
  const sim = await createPhysics();
  const { coach, samples } = fly(sim, "powerloop");
  assert.equal(coach.gates, 2);
  assert.ok(coach.inverted && coach.dive && coach.pull > 340);
  assert.deepEqual([...new Set(samples.map((s) => s.stage))], [0, 1, 2, 3]);
  const crossings = samples.filter((s, i) => i > 0 && s.stage !== samples[i - 1].stage);
  assert.deepEqual(
    crossings.map((s) => s.gates),
    [1, 1, 2],
  );
  assert.deepEqual(
    crossings.map((s) => Math.round(s.f.pose[1])),
    [2, 8, 2],
  );
  assert.ok(crossings.every((s) => Math.abs(s.f.pose[2] + gate.distance) < 0.15 && Math.abs(s.f.pose[0]) < 0.2));
  assert.ok(crossings[1].pull > 160 && crossings[1].pull < 205);
  const [header, ...lines] = telemetry(crossings, DT, 18, "powerloop").trim().split("\r\n");
  assert.doesNotMatch(header, /laps|radius_m/);
  assert.equal(lines.length, 3);
  const cols = header.split(",");
  for (const [index, line] of lines.entries()) {
    const row = line.split(",");
    assert.equal(row.length, cols.length);
    assert.equal(row[cols.indexOf("trick")], "powerloop");
    assert.equal(+row[cols.indexOf("passes")], crossings[index].gates);
  }
});

// Fly the same over-high approach with the same controller, changing only the field.
test("crossbar causes a real impact, and switching fields removes its collider", async () => {
  const sim = await createPhysics();
  for (const id of ["powerloop", "roll", "split", "powerloop"]) {
    let f = sim.reset(id);
    const coach = new AcroCoach(id);
    for (let i = 0; i < 450; i++) {
      const controls = demo("powerloop", f, i * DT);
      if (i > 200) controls[2] += 0.154;
      f = sim.step(controls, true);
      coach.update(f, controls, DT);
      if (coach.failed || -f.pose[2] > gate.distance + 0.5) break;
    }
    if (id === "powerloop") {
      assert.ok(f.impacts > 0);
      assert.match(coach.failed, /Касание ворот/);
      assert.equal(coach.gates, 0);
    } else {
      assert.ok(!f.crashed && !coach.failed && -f.pose[2] > gate.distance + 0.5);
    }
  }
});

function pose(roll = 0, h = 4, s = 0, x = 0) {
  const half = (-roll * Math.PI) / 360;
  return [x, h, -s, 0, 0, Math.sin(half), Math.cos(half), 0, 0, -4];
}

test("quaternion sign and wrap do not count as a full roll", () => {
  const a = pose(179),
    b = pose(-179);
  const flipped = b.map((value, i) => (i >= 3 && i <= 6 ? -value : value));
  for (const current of [b, flipped]) {
    const change = rotationStep(a, current);
    assert.ok(Math.abs(change.roll - 2) < 1e-6);
    assert.equal(Math.abs(change.pull), 0);
  }
});

test("incomplete roll, reversing mid-roll, and roll without the Split-S dive cannot qualify", () => {
  for (const id of ["roll", "split"]) {
    const coach = new AcroCoach(id);
    const tick = (angle) => coach.update({ pose: pose(angle) }, zero, DT);
    for (let n = 0; n <= 180; n += 4) tick(n);
    assert.equal(coach.stage, 2);
    for (let i = 0; i < 50; i++) tick(180);
    assert.ok(!coach.completed);
    if (id === "split") {
      for (let n = 184; n <= 360; n += 4) tick(n);
    } else {
      for (let n = 176; n >= -10; n -= 4) tick(n);
    }
    assert.ok(coach.failed);
    assert.ok(!coach.completed && coach.progress < 1);
  }
});

test("going around the gate, under it backwards or over it without a flip does not qualify", () => {
  const attempt = (crossings) => {
    const coach = new AcroCoach("powerloop");
    for (const [s, h, x] of crossings) {
      coach.update({ pose: pose(0, h, s, x) }, zero, DT);
    }
    assert.ok(!coach.completed && coach.gates < 2);
    return coach.failed;
  };
  assert.match(
    attempt([
      [7, 2, 4],
      [9, 2, 4],
    ]),
    /пролёт/,
  );
  assert.match(
    attempt([
      [7, 2],
      [9, 2],
      [7, 2],
    ]),
    /перекладиной/,
  );
  assert.match(
    attempt([
      [7, 2],
      [9, 2],
      [9, 8],
      [7, 8],
      [7, 2],
      [9, 2],
    ]),
    /Верх петли/,
  );
});

test("an upright flyover followed by a separate backflip cannot be combined into a powerloop", () => {
  const coach = new AcroCoach("powerloop");
  function move(s, h, pitch = 0, vy = 0) {
    const half = (Math.PI * pitch) / 360;
    coach.update({ pose: [0, h, -s, Math.sin(half), 0, 0, Math.cos(half), 0, vy, -4] }, zero, DT);
  }
  move(7, 2);
  move(9, 2);
  move(9, 8);
  move(7, 8);
  for (let pitch = 0; pitch <= 360; pitch += 4) move(5, 8 - pitch / 60, pitch, -3);
  for (let i = 0; i < 60; i++) move(7 + 0.04 * i, 2, 360);
  assert.ok(!coach.completed);
  assert.match(coach.failed, /Pitch раньше/);
});

test("replay prefers a sustained correction to ordinary step instructions", () => {
  const frames = (n, warning, hint) => Array.from({ length: n }, () => ({ score: 50, warning, hint }));
  const normal = frames(150, false, "Держи курс");
  assert.equal(findCorrection(normal, DT), -1);
  assert.equal(findCorrection([...normal, ...frames(3, true, "Рывок"), ...frames(38, true, "Газ +")], DT), 153);
});
