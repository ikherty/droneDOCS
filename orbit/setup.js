// SPDX-License-Identifier: GPL-3.0-or-later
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

export function setup(onTilt) {
  const prefs = read("profile");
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
    $("tilt").value = tilt;
    $("degrees").textContent = tilt + "°";
    $("markers").setAttribute("aria-pressed", String(markers));
    store("profile", { tilt, markers });
    onTilt?.(tilt);
  }
  $("tilt").oninput = () => {
    tilt = +$("tilt").value;
    showProfile();
  };
  $("markers").onclick = () => {
    markers = !markers;
    showProfile();
  };
  showMode();
  showProfile();
  return {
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
