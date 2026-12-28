// SPDX-License-Identifier: GPL-3.0-or-later
import init from "./vendor/flight.js";
import { preset, rateTypes, validRates } from "./rates.js";
import { loadField } from "./fields.js";

// Host input and replay cadence. libfpv runs its own fixed substeps inside fpv_step.
export const DT = 0.01;
export const zero = Object.freeze([0, 0, 0, 0]);
export const defaultQuad = "freestyler-5";
// The page writes a pilot's own quad here before boot. libfpv never overwrites it.
export const customQuad = "orbit-lab-custom";
// Hover throttle of the Freestyler 5" measured by hover() below. The guide's
// throttle commands were tuned on it and scale to other quads by this ratio.
export const referenceHover = 0.221;

// Trainer switches, as advance() in bridge.cpp drives them: ARM on AUX1,
// AUX2-AUX4 and AUX6 low, AUX5 high for Air Mode. Every other slot is cleared
// so an imported diff cannot leave ANGLE or HORIZON on a low switch.
export const trainerSwitches =
  "aux 0 0 0 1700 2100 0 0\naux 1 28 4 1700 2100 0 0\n" +
  Array.from({ length: 18 }, (_, i) => "aux " + (i + 2) + " 0 0 900 900 0 0").join("\n") +
  "\nsave";

const rateNames = ["roll", "pitch", "yaw"].flatMap((axis) => ["rc_rate", "srate", "expo"].map((v) => axis + "_" + v));

// `quad`: { preset, json, tune } for a custom quad JSON (and its Betaflight
// tune). `betaflight`: a saved `diff all` to apply on top of the preset.
export async function createPhysics({ preset: quadName = defaultQuad, json = null, tune = "", betaflight = "" } = {}) {
  const wasm = await init();
  let field, activeRates;
  const call = (fn, text) => {
    const ptr = wasm.stringToNewUTF8(text);
    try {
      const out = fn(ptr);
      return out ? wasm.UTF8ToString(out) : null;
    } finally {
      wasm._free(ptr);
    }
  };
  if (json) {
    const dir = "/training/presets/quad/";
    wasm.FS.mkdirTree(dir);
    wasm.FS.writeFile(dir + customQuad + ".json", JSON.stringify({ ...json, fileName: customQuad, buildIn: false }));
    if (tune) wasm.FS.writeFile(dir + customQuad + ".diff.txt", tune);
  }
  const error = call(wasm._boot, json ? customQuad : quadName);
  if (error) throw Error(error);

  function step(input, arm) {
    const ptr = wasm._advance(DT, ...input, +arm) / Float32Array.BYTES_PER_ELEMENT;
    if (!ptr) throw Error(wasm.UTF8ToString(wasm._errorText()));
    // bridge.cpp reuses its buffer. Keep independent copies for instant replay.
    const data = wasm.HEAPF32;
    return {
      pose: data.slice(ptr, ptr + 10), // position, orientation (xyzw), linear velocity
      voltage: data[ptr + 10],
      armed: !!data[ptr + 11],
      crashed: !!data[ptr + 12],
      peak: data[ptr + 13],
      impacts: data[ptr + 14],
      acro: !!data[ptr + 15],
    };
  }
  function disarm() {
    // The flight controller must see the arm switch go low between attempts.
    for (let i = 0; i < 20; i++) step(zero, false);
  }
  function cli(commands) {
    disarm();
    activeRates = null;
    return call(wasm._cli, commands);
  }
  // A real quad's `diff all`, then the trainer's own switches.
  function importDiff(text) {
    // libfpv starts from `defaults`. Refuse text that is not a diff at all.
    if (!/^\s*(set|feature|aux|profile|rateprofile|batch|beeper|serial|resource|map|mixer|led|vtx)\s/im.test(text))
      return null;
    disarm();
    activeRates = null;
    const report = call(wasm._importDiff, text);
    if (report === null) return null;
    cli(trainerSwitches);
    return report;
  }
  if (betaflight && importDiff(betaflight) === null)
    throw Error("Could not import the diff. Paste the output of diff all or dump.");

  const presetDir = wasm.UTF8ToString(wasm._presetDirectory());
  const readJson = (path) => {
    try {
      return JSON.parse(wasm.FS.readFile(path, { encoding: "utf8" }));
    } catch {
      return null;
    }
  };
  const list = (kind) =>
    wasm.FS.readdir(presetDir + "/" + kind)
      .filter((f) => f.endsWith(".json"))
      .map((f) => readJson(presetDir + "/" + kind + "/" + f))
      .filter((j) => j?.name);

  const physics = {
    step,
    disarm,
    cli,
    importDiff,
    reset(course = "orbit", profile = preset()) {
      if (profile !== null && !validRates(profile)) throw Error("Check the rate values");
      disarm();
      if (profile !== null) {
        const key = [profile.type, ...profile.axes.flat()].join(",");
        if (key !== activeRates) {
          if (!wasm._setRates(profile.type, ...profile.axes.flat())) {
            activeRates = null;
            throw Error("Betaflight rejected the rate profile");
          }
          activeRates = key;
        }
      }
      if (field !== course) {
        loadField(wasm, course);
        field = course;
      }
      wasm._respawn();
      let frame;
      for (let i = 0; i < 35; i++) frame = step(zero, false);
      return frame;
    },
    // The rate profile Betaflight flies now, or null if the trainer cannot edit it.
    rates() {
      const out = cli(["rates_type", ...rateNames].map((name) => "get " + name).join("\n")) ?? "";
      const value = (name) => out.match(new RegExp("^" + name + " = (\\S+)", "m"))?.[1];
      const type = rateTypes.findIndex((r) => r.name.toUpperCase() === value("rates_type"));
      const numbers = rateNames.map((name) => Number(value(name)));
      const profile = { type, axes: [0, 3, 6].map((i) => numbers.slice(i, i + 3)) };
      return validRates(profile) ? profile : null;
    },
    // Average throttle that holds 2 m, the reference for the guide's commands.
    hover() {
      let f = physics.reset("roll", preset());
      // The orbit guide's altitude hold, with an integrator for the base.
      let base = 0.2,
        sum = 0,
        count = 0;
      for (let i = 0; i < 600; i++) {
        const [, h, , , , , , , vy] = f.pose;
        base = Math.min(1, Math.max(0, base + DT * 0.12 * (2 - h - 0.5 * vy)));
        const gas = Math.min(1, Math.max(0, base + 0.093 * (2 - h) - 0.064 * vy));
        f = step(i < 5 ? zero : [0, 0, gas, 0], true);
        if (f.crashed || !f.armed) return 1;
        if (i >= 450) {
          sum += gas;
          count++;
        }
      }
      disarm();
      return Math.min(1, sum / count);
    },
    catalog() {
      const quads = wasm.FS.readdir(presetDir + "/quad")
        .filter((f) => f.endsWith(".json") && !f.startsWith(customQuad))
        .map((f) => {
          const json = readJson(presetDir + "/quad/" + f);
          let tune = "";
          try {
            tune = wasm.FS.readFile(presetDir + "/quad/" + f.replace(/\.json$/, ".diff.txt"), { encoding: "utf8" });
          } catch {
            // Most presets fly libfpv's default tune.
          }
          return json && { file: f.replace(/\.json$/, ""), json, tune };
        })
        .filter(Boolean);
      return { quads, motor: list("motor"), propeller: list("propeller"), battery: list("battery") };
    },
    // Betaflight's UART1 for the Configurator (configurator.js). While linked,
    // MSP replies are kept for pull(); the trainer's own CLI is refused.
    serial: {
      link: (on) => !!wasm._serialLink(+on),
      push(bytes) {
        const ptr = wasm._malloc(bytes.length);
        try {
          wasm.HEAPU8.set(bytes, ptr);
          return wasm._serialPush(ptr, bytes.length);
        } finally {
          wasm._free(ptr);
        }
      },
      pull() {
        const ptr = wasm._malloc(4096);
        try {
          const n = wasm._serialPull(ptr, 4096);
          return wasm.HEAPU8.slice(ptr, ptr + n);
        } finally {
          wasm._free(ptr);
        }
      },
    },
    reason: () => wasm.UTF8ToString(wasm._reason()),
    audio() {
      const ptr = wasm._sound() / Float32Array.BYTES_PER_ELEMENT;
      return wasm.HEAPF32.subarray(ptr, ptr + 4096);
    },
  };
  return physics;
}
