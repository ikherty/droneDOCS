// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createPhysics, defaultQuad, DT, referenceHover, zero } from "../docs/public/orbit/physics.js";
import { Coach, metrics } from "../docs/public/orbit/trainer.js";
import { AcroCoach } from "../docs/public/orbit/acro-coach.js";
import { FlightGuide } from "../docs/public/orbit/guidance.js";
import { preset } from "../docs/public/orbit/rates.js";
import { changesConfig, lineup } from "../docs/public/orbit/quad.js";
import { lessons } from "../docs/public/orbit/lessons.js";

function demo(sim, id, gas, rates = preset()) {
  let f = sim.reset(id, rates);
  const coach = id === "orbit" ? new Coach() : new AcroCoach(id, gas);
  const guide = new FlightGuide(id, rates, [1, 1, 1, 1], gas);
  for (let i = 0; i < 3500 && !coach.failed && !coach.completed && !(coach.laps >= 2); i++) {
    const target = guide.suggest(f, coach, zero, DT);
    f = sim.step(i ? target : zero, true);
    assert.ok(f.armed && f.acro, id + " at " + i);
    if (id === "orbit") coach.update(metrics(f), DT, target, target);
    else coach.update(f, target, DT, target);
  }
  return coach;
}

test("the default quad hovers at the throttle the guide was tuned for", async () => {
  const sim = await createPhysics();
  assert.ok(Math.abs(sim.hover() - referenceHover) < 0.01);
});

test("every libfpv preset builds and the guide, rescaled to its hover throttle, flies its demos", async () => {
  const { quads } = (await createPhysics()).catalog();
  assert.ok(quads.length >= 9 && quads.some((q) => q.file === defaultQuad));
  const missed = [];
  for (const { file } of quads) {
    const sim = await createPhysics({ preset: file });
    const hover = sim.hover();
    assert.ok(hover > 0.1 && hover < 0.4, file + " hover " + hover);
    for (const id of Object.keys(lessons)) {
      const coach = demo(sim, id, hover / referenceHover);
      if (!(coach.completed || coach.laps >= 2) || coach.score < 75) missed.push(file + "/" + id);
    }
  }
  // A 65 mm 1S whoop lacks the thrust to loop over a 4 m gate.
  assert.deepEqual(missed, ["betafpv-air65-ii/powerloop"]);
});

test("the quads offered in the trainer are libfpv presets, the default among them", async () => {
  const files = (await createPhysics()).catalog().quads.map((q) => q.file);
  for (const { file } of lineup) assert.ok(files.includes(file), file);
  assert.ok(lineup.some((q) => q.file === defaultQuad));
});

test("custom parts change the physics of the chosen frame", async () => {
  const { quads } = (await createPhysics()).catalog();
  const { json } = quads.find((q) => q.file === defaultQuad);
  const stock = (await createPhysics()).hover();
  const heavy = await createPhysics({ preset: defaultQuad, json: { ...json, battery: "Generic 6S1P 4200mAh Li-ion" } });
  assert.ok(heavy.hover() > stock + 0.03);
  assert.equal(heavy.cli("get rates_type").match(/rates_type = (\w+)/)[1], "ACTUAL");
});

const diff = `# Betaflight / STM32F405 (S405) 4.5.1
resource MOTOR 1 B00
serial 0 64 115200 57600 0 115200
feature -TELEMETRY
aux 0 0 2 1700 2100 0 0
aux 1 1 3 900 1300 0 0
aux 2 2 1 1300 1700 0 0
profile 0
set p_roll = 52
rateprofile 0
set rates_type = BETAFLIGHT
set roll_rc_rate = 120
set roll_srate = 75
set roll_expo = 20
save`;

test("an imported diff keeps its tune and rates but the trainer's switches keep Acro", async () => {
  const sim = await createPhysics();
  const report = sim.importDiff(diff);
  assert.match(report, /Skipped/);
  assert.match(sim.cli("get p_roll"), /p_roll = 52/);
  const rates = sim.rates();
  assert.deepEqual(rates.type, 0);
  assert.deepEqual(rates.axes[0], [120, 75, 20]);
  const aux = sim.cli("aux").match(/^aux \d+ [1-9]\d* .*$/gm);
  assert.deepEqual(aux, ["aux 1 28 4 1700 2100 0 0"]);
  // ANGLE sat on a low AUX4 position in the diff. Flying the roll demo proves Acro.
  const coach = demo(sim, "roll", 1, rates);
  assert.ok(coach.completed && coach.score > 85);

  // A snapshot restores the same tune in a fresh module, as on the next visit.
  const snapshot = sim.cli("diff all");
  const next = await createPhysics({ betaflight: snapshot });
  assert.match(next.cli("get p_roll"), /p_roll = 52/);
  assert.deepEqual(next.rates(), rates);
  assert.equal(next.importDiff("hello"), null);
});

test("CLI commands that only print do not count as configuration changes", () => {
  assert.equal(changesConfig("get p_roll\ndiff all\n# note\n"), false);
  assert.equal(changesConfig("get p_roll\nset p_roll = 50"), true);
  assert.equal(changesConfig("rateprofile 1"), true);
});

test("the trainer speaks English only and keeps the FPV terms", () => {
  const dir = new URL("../docs/public/orbit/", import.meta.url);
  const pages = readdirSync(dir).filter((file) => /\.(js|html)$/.test(file));
  for (const file of [...pages, "source/index.html"])
    assert.doesNotMatch(readFileSync(new URL(file, dir), "utf8"), /[А-Яа-яЁё]/, file);
  assert.deepEqual(
    Object.values(lessons).map((lesson) => lesson.name),
    ["Orbit", "Roll", "Split-S", "Powerloop"],
  );
});
