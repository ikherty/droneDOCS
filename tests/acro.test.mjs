// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { createPhysics, DT, zero } from "../docs/public/orbit/physics.js";
import { demo } from "./pilot.mjs";
import { AcroCoach, rotationStep } from "../docs/public/orbit/acro-coach.js";
import { Quaternion, Vector3 } from "../docs/public/orbit/vendor/three.js";
import { axes } from "../docs/public/orbit/trainer.js";
import { gate } from "../docs/public/orbit/fields.js";
import { record, findCorrection, telemetry } from "../docs/public/orbit/replay.js";

test("all courses keep bank when roll is released in manual Acro", async () => {
  const sim = await createPhysics();
  for (const id of ["orbit", "roll", "split", "powerloop", "free"]) {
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
      assert.match(coach.failed, /Gate strike/);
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

test("small Acro course corrections stay outside the roll and Split-S attempts", async () => {
  const sim = await createPhysics();
  for (const id of ["roll", "split"]) {
    const coach = new AcroCoach(id);
    let frame = sim.reset(id);
    let bank = 0;
    for (let i = 0; i < 380; i++) {
      // Fly the approach, bank about 24 degrees and immediately level out.
      const input = demo(id, frame, Math.min(i * DT, 2.4));
      if (i >= 225 && i < 245) input[0] = 0.4;
      if (i >= 245 && i < 266) input[0] = -0.4;
      frame = sim.step(input, true);
      const { right, up } = axes(frame.pose);
      bank = Math.max(bank, (Math.abs(Math.atan2(right[1], up[1])) * 180) / Math.PI);
      coach.update(frame, input, DT);
    }
    assert.ok(bank > 22 && bank < 30);
    assert.ok(frame.armed && !frame.crashed && Math.abs(axes(frame.pose).right[1]) < 0.05);
    assert.equal(coach.failed, "", id);
    assert.equal(coach.progress, 0);
    assert.equal(coach.score, 0);
    assert.equal(coach.completed, false);
  }
});

test("a completed rotation gets time to recover its heading without being told to keep rolling", () => {
  const coach = new AcroCoach("roll");
  for (let angle = 0; angle <= 360; angle += 4) coach.update({ pose: pose(angle) }, zero, DT);
  const hold = (yaw) => {
    const q = pose(360);
    q[4] = -Math.sin((yaw * Math.PI) / 360);
    q[6] = -Math.cos((yaw * Math.PI) / 360);
    coach.update({ pose: q }, zero, DT);
  };
  for (let i = 0; i < 530; i++) hold(Math.min(35, i * 2));
  assert.equal(coach.failed, "");
  assert.equal(coach.completed, false);
  assert.match(coach.hint, /original heading/);
  for (let i = 35; i > 0; i--) hold(i);
  for (let i = 0; i < 40; i++) hold(0);
  assert.ok(coach.completed);
});

test("Split-S uses the latest entry after a steep climb and a banked approach", () => {
  for (const approachBank of [0, 16]) {
    const coach = new AcroCoach("split");
    const x = new Vector3(1, 0, 0);
    const z = new Vector3(0, 0, 1);
    const rotation = (axis, degrees) => new Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180);
    const frame = (h, roll, pull = 0, vy = 0) => {
      // At 38° nose down it takes another 142° of body pitch after inversion
      // to exit on the opposite heading with a level horizon.
      const q = rotation(x, -38).multiply(rotation(z, -roll)).multiply(rotation(x, pull));
      coach.update({ pose: [0, h, 0, ...q.toArray(), 0, vy, pull >= 120 ? 4 : -4] }, zero, DT);
    };
    coach.update({ pose: pose(0, 0) }, zero, DT);
    coach.update({ pose: pose(0, 1.5) }, zero, DT);
    for (let bank = 0; bank < approachBank; bank += 4) frame(1.5, bank);
    for (let i = 0; i <= 150; i++) frame(1.5 + i * 0.05, approachBank, 0, 5);
    for (let bank = approachBank; bank <= 180; bank += 4) frame(9, bank);
    for (let pitch = 0; pitch <= 142; pitch += 2) frame(9 - (5 * pitch) / 142, 180, pitch, -7);
    for (let i = 0; i < 45; i++) frame(4, 180, 142);
    assert.equal(coach.failed, "");
    assert.ok(coach.completed, "bank " + approachBank + "°");
    assert.ok(coach.score > 95);
  }
});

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

test("going around the gate or under it backwards does not qualify", () => {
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
    /straight through/,
  );
  assert.match(
    attempt([
      [7, 2],
      [9, 2],
      [7, 2],
    ]),
    /top bar/,
  );
});

test("reject an upright return immediately at the top crossing, before a separate backflip", () => {
  const coach = new AcroCoach("powerloop");
  for (const [s, h] of [
    [7, 2],
    [9, 2],
    [9, 8],
  ])
    coach.update({ pose: pose(0, h, s) }, zero, DT);
  assert.equal(coach.gates, 1);
  assert.equal(coach.failed, "");
  coach.update({ pose: pose(0, 8, 7) }, zero, DT);
  assert.match(coach.failed, /Pitch earlier/);
});

test("replay prefers a sustained correction to ordinary step instructions", () => {
  const frames = (n, warning, hint) => Array.from({ length: n }, () => ({ score: 50, warning, hint }));
  const normal = frames(150, false, "Hold heading");
  assert.equal(findCorrection(normal, DT), -1);
  assert.equal(findCorrection([...normal, ...frames(3, true, "Jerk"), ...frames(38, true, "Throttle +")], DT), 153);
});

test("free flight loads the gate collider, records no coaching mistakes, and exports valid CSV", async () => {
  const sim = await createPhysics();
  let f = sim.reset("free");
  const freeCoach = {
    hint: "",
    score: 0,
    progress: 0,
    time: 0,
    stage: 0,
    roll: 0,
    pull: 0,
    gates: 0,
    target: 0,
    turn: 0,
    warning: false,
    failed: "",
    completed: false,
  };
  const samples = [];
  for (let i = 0; i < 450; i++) {
    const controls = demo("powerloop", f, i * DT);
    if (i > 200) controls[2] += 0.154;
    f = sim.step(controls, true);
    freeCoach.time = (i + 1) * DT;
    samples.push(record(f, controls, freeCoach, controls, null, [0, 0, 0, 0]));
    if (f.impacts > 0) break;
  }
  assert.ok(f.impacts > 0, "free flight field should keep the gate collider");
  assert.equal(findCorrection(samples, DT), -1);
  const [header, line] = telemetry(samples, DT, 18, "free", undefined, "free").trim().split("\r\n");
  const cols = header.split(",");
  const row = line.split(",");
  assert.equal(row.length, cols.length);
  assert.equal(row[cols.indexOf("trick")], "free");
  assert.equal(row[cols.indexOf("mode")], "free");
});
