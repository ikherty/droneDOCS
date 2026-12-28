// SPDX-License-Identifier: GPL-3.0-or-later
import { clamp } from "./trainer.js";

const steps = [
  "Throttle down, other axes centered",
  "Roll right",
  "Roll left",
  "Pitch forward",
  "Pitch back",
  "Throttle up",
  "Throttle down",
  "Yaw right",
  "Yaw left",
];
const labels = ["Roll", "Pitch", "Throttle", "Yaw"];
const key = (p) => "orbit-pad-v2:" + p.id + ":" + p.axes.length;

export function defaultProfile() {
  // Standard Mode 2 AETR channel order and full [-1, 1] axis range.
  return [0, 1, 2, 3].map((index) => ({ index, center: 0, low: -1, high: 1 }));
}
export function validProfile(profile, raw) {
  return (
    Array.isArray(profile) &&
    profile.length === 4 &&
    new Set(profile.map((a) => a?.index)).size === 4 &&
    profile.every(
      (a) =>
        Number.isInteger(a?.index) &&
        Number.isFinite(raw[a.index]) &&
        [a.high, a.low, a.center].every((v) => Number.isFinite(v) && Math.abs(v) <= 1) &&
        Math.abs(a.high - a.center) >= 0.24 &&
        Math.abs(a.low - a.center) >= 0.24 &&
        (a.high - a.center) * (a.low - a.center) < 0,
    )
  );
}
export function normalize(raw, profile) {
  // Throttle is unsprung. Even with an older saved profile its centre is
  // arbitrary, so only the two measured endpoints define its response.
  const [roll, pitch, throttle, yaw] = profile;
  const gas = clamp((raw[throttle.index] - throttle.low) / (throttle.high - throttle.low), 0, 1);
  return [read(raw, roll), read(raw, pitch), gas, read(raw, yaw)];
}
function read(raw, a) {
  const d = raw[a.index] - a.center;
  const v = d / (d * (a.high - a.center) > 0 ? a.high - a.center : a.center - a.low);
  if (Math.abs(v) <= 0.015) return 0;
  return Math.sign(v) * Math.min(1, (Math.abs(v) - 0.015) / 0.985);
}
export function radio(browser = window) {
  const { document, navigator, Option } = browser;
  const $ = (id) => document.getElementById(id);
  const devices = () => Array.from(navigator.getGamepads()).filter((p) => p?.connected);
  let active,
    device,
    profile = [],
    calibrated = false,
    draft = null,
    signature = "",
    rows = [];
  // Radios the pilot switched away from: not picked up again on their own.
  const declined = new Set();
  function saved(p) {
    try {
      const axes = JSON.parse(browser.localStorage.getItem(key(p)));
      if (validProfile(axes, p.axes)) return axes;
    } catch {
      /* Corrupt or unavailable storage. A session profile still works. */
    }
    return [];
  }
  function resolveProfile(p) {
    if (!p) return { axes: [], calibrated: false };
    const axes = saved(p);
    if (axes.length === 4) return { axes, calibrated: true };
    const defaults = defaultProfile();
    if (validProfile(defaults, p.axes)) return { axes: defaults, calibrated: false };
    return { axes: [], calibrated: false };
  }
  function choose(p) {
    device = p;
    draft = null;
    ({ axes: profile, calibrated } = resolveProfile(p));
    $("warning").textContent = "";
  }
  function use(p, axes, isCalibrated = false) {
    declined.delete(p.id);
    active = { index: p.index, id: p.id, count: p.axes.length, axes, calibrated: isCalibrated };
  }
  function update() {
    if (!$("radio").open) return;
    let pads = [];
    try {
      pads = devices();
    } catch {
      $("warning").textContent = "The browser blocked the Gamepad API.";
    }
    const sig = JSON.stringify(pads.map((p) => [p.id, p.index, p.axes.length]));
    const select = $("device");
    if (sig !== signature) {
      signature = sig;
      const keep = select.value;
      select.replaceChildren(...pads.map((p) => new Option(p.id, String(p.index))));
      if (!pads.length) select.add(new Option("No devices", ""));
      if (pads.some((p) => String(p.index) === keep)) select.value = keep;
    }
    const pad = pads.find((p) => String(p.index) === select.value);
    if (pad?.index !== device?.index || pad?.id !== device?.id || pad?.axes.length !== device?.axes.length) choose(pad);
    device = pad;
    const raw = pad?.axes || [];
    if (rows.length !== raw.length) {
      $("axes").replaceChildren();
      rows = Array.from(raw, () => {
        const parts = ["span", "meter", "span"].map((tag) => document.createElement(tag));
        parts[1].min = -1;
        parts[1].max = 1;
        $("axes").append(...parts);
        return parts;
      });
    }
    rows.forEach(([label, meter, out], i) => {
      label.textContent = labels[(draft?.axes || profile).findIndex((a) => a.index === i)] || "Axis " + i;
      meter.value = raw[i];
      out.textContent = raw[i].toFixed(2);
    });
    $("calibrate").disabled = raw.length < 4;
    $("calibrate").textContent = draft ? "Accept · Enter" : calibrated ? "Calibrate again" : "Calibrate";
    $("use").disabled = !!draft || profile.length !== 4 || active?.index === pad?.index;
    $("prompt").textContent = !pad
      ? "Waiting for input…"
      : raw.length < 4
      ? "Four axes are needed"
      : draft
      ? draft.step + 1 + "/9 · " + steps[draft.step] + " — hold it and press Enter"
      : active?.index === pad.index
      ? active.calibrated
        ? "Radio ready. Close this window and fly."
        : "Using default AETR mapping. Close this window and fly, or calibrate if needed."
      : calibrated
      ? "Calibrated before. Press Use this radio."
      : profile.length === 4
      ? "Default AETR mapping ready. Press Use this radio, or Calibrate if axes differ."
      : "Press Calibrate and follow the steps, one stick at a time.";
  }
  $("calibrate").onclick = () => {
    update();
    if (!device) return;
    $("warning").textContent = "";
    if (!draft) {
      draft = { step: 0, axes: [] };
      update();
      return;
    }
    const raw = Array.from(device.axes);
    if (!raw.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)) {
      $("warning").textContent = "Invalid signal from the radio. Check the connection.";
      return;
    }
    const { step, axes, center, top } = draft;
    if (step === 0) draft.center = raw;
    else if (step % 2) {
      const choices = raw
        .map((v, index) => ({ index, d: Math.abs(v - center[index]) }))
        .filter((x) => !axes.some((a) => a.index === x.index))
        .sort((a, b) => b.d - a.d);
      if (!choices.length || choices[0].d < 0.24) {
        $("warning").textContent = "Move one new axis to its stop.";
        return;
      }
      if (choices[1]?.d > choices[0].d * 0.7) {
        $("warning").textContent = "Move only one stick along one axis.";
        return;
      }
      const i = choices[0].index;
      draft.top = { index: i, center: center[i], high: raw[i] };
    } else {
      const low = raw[top.index];
      // Keep the existing profile format. For throttle derive a midpoint
      // from its stops instead of requiring a manually centred stick.
      if (axes.length === 2) top.center = (top.high + low) / 2;
      if (Math.abs(low - top.center) < 0.24 || (low - top.center) * (top.high - top.center) >= 0) {
        $("warning").textContent = "Now all the way the other way.";
        return;
      }
      axes.push({ ...top, low });
    }
    if (++draft.step === steps.length) {
      profile = axes;
      calibrated = true;
      draft = null;
      try {
        browser.localStorage.setItem(key(device), JSON.stringify(profile));
      } catch {
        $("warning").textContent = "Profile saved for this session only.";
      }
      // Calibrated: fly with it right away.
      use(device, profile, true);
      update();
      return;
    }
    update();
  };
  $("use").onclick = () => {
    if (device && profile.length === 4) {
      use(device, profile, calibrated);
      $("radio").close();
    }
  };
  $("keyboard").onclick = () => {
    // Every radio attached now, so that none takes over from the keyboard.
    try {
      for (const p of devices()) declined.add(p.id);
    } catch {
      /* No Gamepad API: nothing to pick up anyway. */
    }
    active = null;
    $("radio").close();
  };
  $("radio").onclose = () => {
    draft = null;
  };
  return {
    update,
    // Plug and play: use a saved calibration when present, otherwise fall back
    // to the default AETR mapping and full range until the pilot calibrates.
    scan() {
      if (active) return "";
      let pads = [];
      try {
        pads = devices();
      } catch {
        return "";
      }
      for (const p of pads) {
        if (declined.has(p.id)) continue;
        const { axes, calibrated: isCalibrated } = resolveProfile(p);
        if (axes.length === 4) {
          use(p, axes, isCalibrated);
          return "connected";
        }
      }
      return pads.some((p) => p.axes.length >= 4 && !declined.has(p.id)) ? "found" : "";
    },
    get connected() {
      return !!active;
    },
    get calibrated() {
      return !!active?.calibrated;
    },
    read() {
      if (!active) return null;
      let p;
      try {
        p = navigator.getGamepads()[active.index];
      } catch {
        /* Access can be revoked while flying. */
      }
      if (
        !p?.connected ||
        p.id !== active.id ||
        p.axes.length !== active.count ||
        !active.axes.every((a) => Number.isFinite(p.axes[a.index]))
      ) {
        active = null;
        return null;
      }
      return normalize(p.axes, active.axes);
    },
  };
}
