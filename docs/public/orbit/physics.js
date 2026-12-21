// SPDX-License-Identifier: GPL-3.0-or-later
import init from "./vendor/flight.js";
import { preset, validRates } from "./rates.js";
import { loadField } from "./fields.js";

// Host input and replay cadence. libfpv runs its own fixed substeps inside fpv_step.
export const DT = 0.01;
export const zero = Object.freeze([0, 0, 0, 0]);

export async function createPhysics() {
  const wasm = await init();
  let field, activeRates;
  const error = wasm._boot();
  if (error) throw Error(wasm.UTF8ToString(error));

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
  return {
    step,
    disarm,
    reset(course = "orbit", profile = preset()) {
      if (!validRates(profile)) throw Error("Проверь значения рейтов");
      disarm();
      const key = [profile.type, ...profile.axes.flat()].join(",");
      if (key !== activeRates) {
        if (!wasm._setRates(profile.type, ...profile.axes.flat())) {
          activeRates = null;
          throw Error("Betaflight не принял профиль рейтов");
        }
        activeRates = key;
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
    reason: () => wasm.UTF8ToString(wasm._reason()),
    audio() {
      const ptr = wasm._sound() / Float32Array.BYTES_PER_ELEMENT;
      return wasm.HEAPF32.subarray(ptr, ptr + 4096);
    },
  };
}
