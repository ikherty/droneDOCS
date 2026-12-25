// SPDX-License-Identifier: GPL-3.0-or-later
import { degrees, rateAxes, rateTypes, preset, validRates } from "./rates.js";
import { assistance, nextHelp } from "./guidance.js";

const $ = (id) => document.getElementById(id);
const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem("orbit-lab:" + key));
  } catch {
    return null;
  }
};
function store(key, value) {
  try {
    localStorage.setItem("orbit-lab:" + key, JSON.stringify(value));
  } catch {
    // Private browsing may allow in-memory settings only.
  }
}

export function setup() {
  const prefs = read("profile");
  let rates = validRates(prefs?.rates) ? prefs.rates : preset();
  let tilt = Number.isInteger(prefs?.tilt) && prefs.tilt >= 0 && prefs.tilt <= 55 ? prefs.tilt : 18;
  let markers = prefs?.markers !== false;
  // Beginners start with the coach on three axes; the choice is remembered.
  let practice = read("training") !== "solo";
  const inputs = [...$("ownAxes").querySelectorAll("input")];
  const records = {};
  const level = () => (practice ? +$("strength").value / 100 : 0);
  function showMode() {
    const count = inputs.filter((i) => i.checked).length;
    for (const input of inputs) input.disabled = input.checked ? count === 1 : count === 3;
    $("manualNote").hidden = practice;
    $("training").hidden = !practice;
    $("practice").setAttribute("aria-pressed", String(practice));
    $("solo").setAttribute("aria-pressed", String(!practice));
    $("amount").textContent = $("strength").value + "%";
    $("autoGas").hidden = level() === 0 || inputs.find((i) => i.value === "2").checked;
  }
  $("practice").onclick = () => {
    if (+$("strength").value === 0) $("strength").value = 100;
    practice = true;
    store("training", "practice");
    showMode();
  };
  $("solo").onclick = () => {
    practice = false;
    store("training", "solo");
    showMode();
  };
  $("training").oninput = showMode;
  function showProfile() {
    $("profileLabel").textContent = rateTypes[rates.type].name + " · " + tilt + "°";
    $("markers").setAttribute("aria-pressed", String(markers));
    store("profile", { rates, tilt, markers });
  }
  function preview(profile) {
    const paths = $("curves").querySelectorAll("path");
    const ok = validRates(profile);
    $("applyRates").disabled = !ok;
    $("ratePreview").hidden = !ok;
    $("rateMessage").textContent = ok
      ? ""
      : "Check the ranges. The max rate must not be lower than the center sensitivity.";
    if (!ok) return;
    const max = rateAxes.map((_, i) => degrees(profile, i, 1));
    const top = Math.max(...max);
    $("maxRates").replaceChildren(
      ...rateAxes.map((name, i) => {
        const label = document.createElement("div");
        label.textContent = name + " · " + Math.round(max[i]) + "°/s";
        const points = Array.from(
          { length: 61 },
          (_, x) => x * 4 + "," + (86 - (degrees(profile, i, x / 60) * 84) / top).toFixed(2),
        );
        paths[i + 1].setAttribute("d", "M" + points.join(" L"));
        return label;
      }),
    );
    if (max[0] < 550 || max[1] < 225 || max[2] < 80)
      $("rateMessage").textContent =
        "With low rates a rotation takes longer. The coach and demo pilot may run out of height on the exit.";
  }
  function draft() {
    const type = +$("rateType").value;
    const fields = [...$("rateTable").querySelectorAll("input")];
    const scale = [...rateTypes[type].scale, 0.01];
    const axes = rateAxes.map((_, i) =>
      scale.map((unit, j) => {
        const input = fields[i * 3 + j];
        return input.validity.valid ? Math.round(input.valueAsNumber / unit) : NaN;
      }),
    );
    return { type, axes };
  }
  function edit(profile) {
    $("rateType").value = profile.type;
    const { scale, labels, max } = rateTypes[profile.type];
    const columns = [...labels, "Expo"];
    const table = $("rateTable");
    table.replaceChildren();
    for (const col of ["Axis", ...columns]) {
      const cell = document.createElement("span");
      cell.textContent = col;
      table.append(cell);
    }
    for (const [i, name] of rateAxes.entries()) {
      const axis = document.createElement("b");
      axis.textContent = name;
      table.append(axis);
      for (const [j, unit] of [...scale, 0.01].entries()) {
        const input = document.createElement("input");
        input.type = "number";
        input.required = true;
        input.setAttribute("aria-label", name + " " + columns[j]);
        input.min = j === 0 ? unit : 0;
        input.max = (max[j] ?? 100) * unit;
        input.step = unit;
        input.value = (profile.axes[i][j] * unit).toFixed(unit === 0.01 ? 2 : 0);
        table.append(input);
      }
    }
    preview(profile);
  }
  for (const [i, type] of rateTypes.entries()) $("rateType").append(new Option(type.name, String(i)));
  $("rateTable").oninput = () => preview(draft());
  $("rateType").onchange = () => edit(preset(+$("rateType").value));
  $("tilt").oninput = () => {
    $("degrees").textContent = $("tilt").value + "°";
  };
  function openDraft(profile, angle, targets) {
    edit(profile);
    $("tilt").value = angle;
    $("tilt").oninput();
    $("showTargets").checked = targets;
  }
  $("settings").onclick = () => {
    openDraft(rates, tilt, markers);
    $("tuning").showModal();
  };
  $("defaults").onclick = () => {
    openDraft(preset(), 18, true);
    $("tuning").dataset.edited = "";
  };
  $("rateForm").onsubmit = (e) => {
    e.preventDefault();
    const profile = draft();
    if (!validRates(profile)) return;
    rates = profile;
    tilt = +$("tilt").value;
    markers = $("showTargets").checked;
    showProfile();
    $("tuning").close();
  };
  $("markers").onclick = () => {
    markers = !markers;
    showProfile();
  };
  showMode();
  showProfile();
  return {
    get rates() {
      return rates;
    },
    set rates(profile) {
      if (!validRates(profile)) return;
      rates = profile;
      showProfile();
    },
    get markers() {
      return markers;
    },
    get tilt() {
      return tilt;
    },
    adjustTilt(by) {
      tilt = Math.max(0, Math.min(55, tilt + by));
      showProfile();
    },
    session(auto) {
      const manual = [true, true, true, true];
      for (const input of inputs) manual[+input.value] = input.checked;
      const strength = auto ? 1 : level();
      const help = auto ? [1, 1, 1, 1] : assistance(manual, strength);
      return {
        auto,
        help,
        strength,
        rates,
        tilt,
        fade: !auto && strength > 0 && $("fade").checked,
        mode: auto ? "demo" : strength ? "practice" : "manual",
      };
    },
    result(id, session, completed, score) {
      // A replay never calls this. Keep assisted and independent scores apart.
      const key = "score:" + id;
      if (!records[id]) {
        const saved = read(key);
        const best = (mode) =>
          Number.isFinite(saved?.[mode]) && saved[mode] >= 0 && saved[mode] <= 100 ? saved[mode] : null;
        records[id] = { practice: best("practice"), manual: best("manual") };
      }
      const best = records[id];
      if (completed && !session.auto) {
        best[session.mode] = Math.max(best[session.mode] ?? 0, Math.round(score));
        store(key, best);
      }
      $("records").textContent = session.auto
        ? "Demos don't count toward your records."
        : "Best attempts · solo " + (best.manual ?? "—") + " · assisted " + (best.practice ?? "—");
      let note = "";
      if (session.fade) {
        const next = nextHelp(session.strength, completed, score);
        if (next < session.strength) {
          $("strength").value = Math.round(next * 100);
          if (next === 0) {
            practice = false;
            store("training", "solo");
          }
          showMode();
          note = next === 0 ? "Next attempt: solo." : "Assistance on the next attempt: " + $("strength").value + "%.";
        }
      }
      $("nextLevel").textContent = note;
    },
  };
}
