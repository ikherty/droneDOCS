// SPDX-License-Identifier: GPL-3.0-or-later
import { DT, zero } from "./physics.js";
import { preset } from "./rates.js";
import { createScene } from "./scene.js";
import { metrics, Coach, clamp } from "./trainer.js";
import { AcroCoach } from "./acro-coach.js";
import { lessons } from "./lessons.js";
import { radio } from "./radio.js";
import { incident, record, telemetry } from "./replay.js";
import { FlightGuide, mix } from "./guidance.js";
import { setup } from "./setup.js";
import { garage } from "./quad.js";

const $ = (id) => document.getElementById(id);
const text = (id, msg) => {
  if ($(id).textContent !== msg) $(id).textContent = msg;
};
let hangar;
const keys = new Set(),
  pad = radio(),
  settings = setup(() => hangar?.labels()),
  targets = document.querySelectorAll(".sticks .target"),
  applied = document.querySelectorAll(".sticks .applied"),
  sticks = document.querySelectorAll(".sticks i");
hangar = garage({
  idle: () => phase === "idle" && !!physics,
  flying: () => phase === "flight",
  get physics() {
    return physics;
  },
  set physics(next) {
    physics = next;
    reset();
  },
  get tilt() {
    return settings.tilt;
  },
  rates(profile) {
    activeRates = profile ?? preset();
  },
});
let physics,
  activeRates = preset(),
  draw,
  f,
  controls = zero,
  slow = false,
  session,
  instructor,
  fpv = false,
  guides = true;
let phase = "idle",
  coach,
  samples = [],
  time = 0,
  cursor = 0,
  focus = -1,
  mistake = null,
  gas = 0,
  notice = "",
  radioFound = false;
let auto = false,
  armed = false,
  ctx,
  audioTime = 0,
  paused = false;
const modal = () => document.querySelector("dialog[open]");
const freeFlight = {
  name: "Free flight",
  goal: "Fly freely in Acro with no coach or scoring",
  entry: 0,
  scores: [],
  steps: [
    "Take off with throttle and fly freely in Acro mode.",
    "No coach hints, scoring, or auto-assist are active in free flight.",
    "Press R to reset the drone, M for the menu, or Space to stop and review or replay the flight.",
  ],
};
const modes = { ...lessons, free: freeFlight };
const ids = Object.keys(modes);
const requestedCourse = () => {
  const name = location.hash.slice(1);
  return ids.includes(name) ? name : "orbit";
};
let course = requestedCourse();
const isOrbit = () => course === "orbit";
const isFree = () => course === "free";

function showLesson() {
  const lesson = modes[course];
  const free = isFree();
  const loop = course === "powerloop";
  text("title", lesson.name);
  text("mission", lesson.name);
  text("goal", lesson.goal);
  text("guideTitle", lesson.name);
  $("steps").replaceChildren(
    ...lesson.steps.map((step) => {
      const li = document.createElement("li");
      li.textContent = step;
      return li;
    }),
  );
  $("trainingControls").hidden = free;
  $("freeNote").hidden = !free;
  $("demo").hidden = free;
  $("lapGoal").hidden = !isOrbit();
  document.querySelector(".track").hidden = free;
  document.querySelector(".points").hidden = free;
  text("turnLabel", isOrbit() ? "Radius" : free ? "Distance" : loop ? "Loop" : "Bank");
  text("turnGoal", isOrbit() ? " / 5 m" : free ? " m" : course === "split" ? " / 180°" : " / 360°");
  text("speedGoal", isOrbit() ? " / 4 m/s" : " m/s");
  text("aimLabel", { orbit: "Aim", roll: "Heading", split: "Turn", powerloop: "Passes", free: "Climb" }[course]);
  for (const card of document.querySelectorAll("[data-course]")) {
    card.setAttribute("aria-pressed", String(card.dataset.course === course));
  }
}

function choose(id) {
  if (phase !== "idle") return;
  course = id;
  if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
  reset();
  setClean(false);
}

function bindLessons() {
  for (const card of document.querySelectorAll("[data-course]")) {
    const id = card.dataset.course;
    const shortcut = document.createElement("kbd");
    shortcut.textContent = ids.indexOf(id) + 1;
    const name = document.createElement("strong");
    name.textContent = modes[id].name;
    card.append(shortcut, name);
    card.disabled = false;
    card.onclick = () => choose(id);
  }
  window.addEventListener("hashchange", () => {
    if (phase === "idle") choose(requestedCourse());
    else history.replaceState(null, "", "#" + course);
  });
}
function reset() {
  if (!physics) return;
  $("summary").close();
  gas = 0;
  keys.clear();
  armed = false;
  debt = 0;
  f = physics.reset(course, null);
  session = null;
  instructor = null;
  mistake = null;
  focus = -1;
  setClean(false);
  coach = isOrbit()
    ? new Coach()
    : isFree()
    ? {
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
      }
    : new AcroCoach(course, hangar.gas);
  showLesson();
  samples = [];
  cursor = 0;
  time = 0;
  phase = "idle";
  notice = "";
  fpv = false;
  auto = false;
  $("sim").dataset.phase = phase;
  controls = zero;
}
function start(isDemo, allowHighThrottle = false) {
  if (!physics || modal() || (isDemo && isFree())) return;
  if (phase !== "idle") {
    finish();
    return;
  }
  const hadPad = pad.connected;
  const input = pad.read();
  if (!isDemo && hadPad && !input) {
    setClean(false);
    notice = "Radio disconnected. Connect it again.";
    return;
  }
  if (!isDemo && !allowHighThrottle && input && input[2] > 0.03) {
    setClean(false);
    notice = "Lower the throttle";
    return;
  }
  reset();
  auto = isDemo;
  const free = isFree();
  session = free
    ? {
        auto: false,
        help: [0, 0, 0, 0],
        strength: 0,
        rates: activeRates,
        tilt: settings.tilt,
        fade: false,
        mode: "free",
      }
    : { ...settings.session(auto), rates: activeRates };
  instructor = free ? null : new FlightGuide(course, session.rates, session.help, hangar.gas);
  for (const name of document.querySelectorAll("[data-axis]"))
    name.classList.toggle("helped", !auto && session.help[+name.dataset.axis] > 0);
  text("helpLevel", session.mode === "practice" ? "Assist " + Math.round(session.strength * 100) + "%" : "");
  text("pilotKey", auto ? "Demo" : "Your sticks");
  document.activeElement?.blur();
  phase = "flight";
  $("sim").dataset.phase = phase;
  fpv = !auto;
  last = performance.now();
  if (ctx) ctx.resume();
}
function restart() {
  const keepDemo = auto;
  const keepView = phase === "flight" ? fpv : !keepDemo;
  $("summary").close();
  phase = "idle";
  start(keepDemo, true);
  if (phase === "flight") fpv = keepView;
  else {
    const warning = notice;
    reset();
    notice = warning;
  }
}
function review() {
  const firstReview = phase === "flight";
  phase = "review";
  fpv = false;
  cursor = samples.length;
  if (cursor) f = samples[cursor - 1].f;
  const free = isFree();
  const lesson = modes[course];
  if (free) {
    const duration = ((samples.length - 1) * DT).toFixed(1);
    text("result", "FREE FLIGHT   /   " + duration + " S");
    text("points", lesson.name);
    text("records", "");
    text("nextLevel", "");
    text("again", "Again");
    $("breakdown").replaceChildren();
    $("cueMark").hidden = true;
    focus = -1;
    $("focus").hidden = true;
    $("advice").classList.remove("correction");
    text("advice", notice || "Watch the replay, export CSV, or fly again.");
    setClean(false);
    $("summary").showModal();
    return;
  }
  const completed = isOrbit() ? coach.laps >= 2 : coach.completed;
  const result = isOrbit() ? coach.laps.toFixed(2) + " LAPS" : completed ? "COMPLETE" : "ATTEMPT";
  const mode = auto ? "DEMO" : session.strength ? "ASSIST " + Math.round(session.strength * 100) + "%" : "SOLO";
  text("result", mode + "   /   " + result);
  if (firstReview) settings.result(course, session, completed, coach.score);
  text("again", auto ? "Start flying" : "Again");
  text(
    "points",
    completed || coach.time || coach.stage ? lesson.name + " · " + Math.round(coach.score) + " / 100" : "Try again",
  );
  $("breakdown").replaceChildren();
  coach.scores.forEach((value, i) => {
    const bar = document.createElement("progress");
    bar.max = 100;
    bar.value = value;
    const name = document.createElement("span");
    name.textContent = lesson.scores[i];
    const num = document.createElement("b");
    num.textContent = Math.round(value);
    $("breakdown").append(name, bar, num);
  });
  if (firstReview && !auto) mistake = incident(samples, DT, session.tilt);
  const error = mistake;
  $("cueMark").hidden = !error;
  if (error) $("cueMark").style.left = (100 * error.index) / Math.max(1, samples.length - 1) + "%";
  const entry = samples.findIndex((s) => s.stage > 0 || s.laps > 0);
  focus = error?.index ?? (notice ? samples.length - 1 : entry);
  $("focus").hidden = focus < 0;
  text("focusLabel", error ? "Jump to mistake" : notice ? "Jump to stop" : "Jump to trick");
  $("advice").classList.toggle("correction", !!error);
  const detail = error
    ? (focus * DT).toFixed(2) + " s · " + error.title + (error.advice ? ". " + error.advice : "")
    : completed
    ? auto
      ? "Watch the entry in the replay or try it yourself."
      : "Exercise complete."
    : samples.at(-1)?.hint || lesson.steps[0];
  text("advice", notice && notice !== error?.title ? notice + (error ? " " + detail : "") : detail);
  setClean(false);
  $("summary").showModal();
}
function finish(msg = "") {
  if (phase === "replay") {
    review();
    return;
  }
  if (phase !== "flight") return;
  physics.disarm();
  armed = false;
  keys.clear();
  notice = msg;
  if (msg) setClean(false);
  if (samples.length > 10) review();
  else {
    reset();
    notice = msg;
  }
}
function playback(at, onboard = false) {
  if ($("summary").open) $("summary").close();
  phase = "replay";
  paused = false;
  $("seek").max = samples.length;
  cursor = at + 1;
  time = at * DT;
  fpv = onboard;
  f = samples[at].f;
}
function download() {
  const data = telemetry(samples, DT, session.tilt, course, session.rates, session.mode, hangar.name);
  const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = course + "-" + Date.now() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function flyTick() {
  time += DT;
  if (auto) controls = zero;
  else if (pad.connected) {
    const value = pad.read();
    if (!value) {
      finish("Lost the radio link");
      return;
    }
    controls = value;
  } else {
    const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
    const fine = keys.has("ShiftLeft") || keys.has("ShiftRight");
    gas = clamp(gas + DT * axis("KeyW", "KeyS") * (fine ? 0.048 : 0.24), 0, 1);
    const roll = !fine && (course === "roll" || course === "split") ? 0.9 : 0.18;
    const pitch = fine ? 0.18 : course === "split" ? 0.55 : course === "powerloop" ? 0.46 : 0.18;
    controls = [
      axis("ArrowRight", "ArrowLeft") * roll,
      axis("ArrowUp", "ArrowDown") * pitch,
      keys.has("KeyX") ? 0.015 : keys.has("KeyZ") ? Math.min(1, 0.5 * hangar.gas) : gas,
      axis("KeyE", "KeyQ") * 0.22,
    ];
  }
  const pilot = controls;
  if (!armed && !auto && pilot[2] > 0.03) {
    time = 0;
    notice = "Lower the throttle";
    return;
  }
  if (notice === "Lower the throttle") notice = "";
  // Wait for the flight controller to arm. In manual mode every raw channel
  // passes through unchanged, even if the recommendations are visible.
  const recommendation = instructor ? instructor.suggest(f, coach, pilot, DT) : null;
  if (!armed) controls = zero;
  else if (auto) controls = recommendation;
  else if (session.mode === "practice") controls = mix(pilot, recommendation, session.help);
  f = physics.step(controls, true);
  if (!f.armed) {
    if (armed || time > 1.5) finish(armed ? "Motors stopped" : "Arming blocked · " + physics.reason());
    return;
  }
  armed = true;
  if (!f.acro) return finish("The flight controller left Acro. Check the Betaflight modes or reset its settings.");
  if (isOrbit()) coach.update(metrics(f, session.tilt), DT, controls, recommendation);
  else if (isFree()) coach.time = time;
  else coach.update(f, controls, DT, recommendation);
  samples.push(record(f, controls, coach, auto ? controls : pilot, recommendation, session.help));
  cursor = samples.length;
  const [x, h, z] = f.pose;
  const distance = Math.hypot(x, isOrbit() ? z + 5 : z);
  if (coach.failed) finish(coach.failed);
  else if (f.crashed) finish("Crash. Start again.");
  else if (isFree()) return;
  else if (time >= 300) finish("Five minutes are up. Watch the replay or start a new attempt.");
  else if (coach.completed || coach.laps >= 2 || (auto && time > 35)) finish();
  else if (distance > 34 || h > 50 || h < -0.5) finish("Out of bounds. Return to the start.");
}
function sound() {
  if (!ctx || ctx.state !== "running" || phase !== "flight") return;
  if (audioTime < ctx.currentTime) audioTime = ctx.currentTime;
  if (audioTime > ctx.currentTime + 0.04) return;
  const samples = physics.audio();
  const buffer = ctx.createBuffer(1, samples.length, 48000);
  buffer.copyToChannel(samples, 0);
  const src = ctx.createBufferSource(),
    gain = ctx.createGain();
  gain.gain.value = 0.3;
  src.buffer = buffer;
  src.connect(gain);
  gain.connect(ctx.destination);
  src.start(audioTime);
  audioTime += buffer.duration;
}

function flightStatus() {
  if (phase === "idle") return "Ready";
  if (phase === "review") return "Review";
  if (phase === "replay") return paused ? "Paused" : "Replay ×0.65";
  if (auto) return "Demo";
  if (isFree()) return armed ? "Free flight" : "Start";
  if (session?.strength) return "Per axis";
  return armed ? "Flying" : "Start";
}

function render() {
  const panel = $("sim");
  if (panel.dataset.phase !== phase) panel.dataset.phase = phase;
  const idle = phase === "idle",
    replaying = phase === "replay";
  const sample = samples[cursor - 1];
  const tilt = session?.tilt ?? settings.tilt;
  const m = metrics(f, tilt);
  const input = sample?.input ?? controls;
  const free = isFree();
  const showTarget = !!sample && !auto && !free && settings.markers;
  const showOutput = !!sample && session.mode === "practice";
  function place(dots, channels) {
    const [r, p, t, y] = channels;
    for (const [index, [x, v]] of [
      [y, 2 * t - 1],
      [r, p],
    ].entries()) {
      dots[index].style.left = 50 + x * 42 + "%";
      dots[index].style.top = 50 - v * 42 + "%";
    }
  }
  if (!idle) {
    place(sticks, sample?.pilot ?? input);
    for (const dot of targets) dot.hidden = !showTarget;
    for (const dot of applied) dot.hidden = !showOutput;
    if (showTarget) place(targets, sample.recommended);
    if (showOutput) place(applied, input);
    $("legend").hidden = !showTarget && !showOutput;
    $("targetKey").hidden = !showTarget;
    $("outputKey").hidden = !showOutput;
    $("markers").hidden = auto || free;
  }
  const progress = sample?.progress || 0;
  const loop = course === "powerloop";
  const heightTarget = sample?.target ?? modes[course].entry;
  text("height", m.h.toFixed(1));
  text("altGoal", free ? " m" : loop && sample?.gates === 1 ? " m" : " / " + heightTarget + " m");
  if (isOrbit()) {
    text("radius", m.r.toFixed(1));
    text("speed", Math.abs(m.speed) < 0.05 ? "0.0" : m.speed.toFixed(1));
    text("aim", Math.round(m.aim) + "°");
    text("laps", (sample?.laps || 0).toFixed(2));
  } else if (free) {
    text("radius", Math.hypot(f.pose[0], f.pose[2]).toFixed(1));
    text("speed", Math.hypot(m.vx, m.vy, m.vz).toFixed(1));
    text("aim", (Math.abs(m.vy) < 0.05 ? "0.0" : m.vy.toFixed(1)) + " m/s");
    text("laps", (Math.max(0, cursor - 1) * DT).toFixed(1) + " s");
  } else {
    text("radius", Math.round((loop ? sample?.pull : sample?.roll) || 0) + "°");
    text("speed", Math.hypot(m.vx, m.vz).toFixed(1));
    text("aim", loop ? (sample?.gates || 0) + " / 2" : Math.round(sample?.turn || 0) + "°");
    text("laps", Math.round(progress * 100) + "%");
  }
  text("throttle", Math.round(input[2] * 100) + "%");
  text("score", sample?.score ? String(Math.round(sample.score)) : "—");
  $("progress").style.width = progress * 100 + "%";
  text("status", flightStatus());
  text("battery", f.voltage.toFixed(1) + " V");
  text("padLabel", pad.connected ? "USB radio" : "Keyboard");
  text(
    "padAction",
    pad.connected
      ? pad.calibrated
        ? "Set up"
        : "Default · calibrate"
      : radioFound
      ? "Radio found · calibrate"
      : "Connect a radio",
  );
  $("pad").classList.toggle("connected", pad.connected);
  $("pad").classList.toggle("found", radioFound && !pad.connected);
  $("pace").hidden = replaying;
  text("viewLabel", fpv ? "FPV" : "Overview");
  text("stopLabel", replaying ? "Back to review" : "Stop");
  $("pause").hidden = $("scrub").hidden = !replaying;
  if (replaying) {
    text("pause", paused ? "Resume" : "Pause");
    $("seek").value = cursor;
    text("clock", ((cursor - 1) * DT).toFixed(1) + " s");
  }
  $("guides").setAttribute("aria-pressed", String(guides));
  $("cross").hidden = !fpv;
  if (idle) {
    const warning = notice || (pad.connected && input[2] > 0.03 ? "Lower the throttle" : "");
    text("preflight", warning);
  } else {
    const near = replaying && mistake && cursor - 1 >= focus && cursor - 1 <= Math.max(mistake.peak, focus + 0.65 / DT);
    const waitingThrottle = phase === "flight" && !armed && notice === "Lower the throttle";
    $("hint").classList.toggle("correction", !!near || waitingThrottle);
    text(
      "hint",
      waitingThrottle
        ? notice
        : guides
        ? near
          ? mistake.title
          : sample
          ? sample.hint || (free ? "" : "Spinning up the motors…")
          : "Spinning up the motors…"
        : "",
    );
  }
  draw(f, fpv, idle || guides, tilt, samples, cursor, course);
}
let last = 0,
  debt = 0;
function tick(now) {
  try {
    update(now);
    requestAnimationFrame(tick);
  } catch (error) {
    fail(error);
  }
}
function update(now) {
  const dt = clamp((now - last) / 1000, 0, 0.06);
  last = now;
  if (phase === "flight") {
    debt += dt * (slow ? 0.5 : 1);
    while (debt >= DT && phase === "flight") {
      debt -= DT;
      flyTick();
    }
    sound();
  } else if (phase === "replay" && !paused) {
    time += dt * 0.65;
    cursor = Math.min(samples.length, Math.floor(time / DT) + 1);
    f = samples[cursor - 1].f;
    if (cursor === samples.length) review();
  } else if (phase === "idle") {
    debt = 0;
    pad.update();
    const found = pad.scan();
    radioFound = found === "found";
    const had = pad.connected;
    controls = pad.read() || zero;
    if (had && !pad.connected) notice = "Radio disconnected · keyboard selected";
    if (notice === "Lower the throttle" && pad.connected && controls[2] <= 0.03) notice = "";
  }
  render();
}
function setClean(clean) {
  $("sim").classList.toggle("clean", clean);
  $("hud").title = clean ? "Show interface (U)" : "Hide interface (U)";
  $("hud").setAttribute("aria-label", $("hud").title);
  $("hud").setAttribute("aria-pressed", String(clean));
}
// A click on the backdrop closes a dialog as Escape does, unless it holds
// edits that are not applied yet (data-edited, cleared when they are).
function dismissable(dialog) {
  let outside = false;
  const beyond = (e) => {
    const r = dialog.getBoundingClientRect();
    return (
      e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    );
  };
  const edited = (e) => {
    if (e.target.id !== "tilt") dialog.dataset.edited = "";
  };
  dialog.addEventListener("input", edited);
  dialog.addEventListener("change", edited);
  dialog.addEventListener("submit", () => delete dialog.dataset.edited);
  dialog.addEventListener("close", () => delete dialog.dataset.edited);
  // A text selection that ends on the backdrop is not a click on it.
  dialog.addEventListener("pointerdown", (e) => (outside = beyond(e)));
  dialog.addEventListener("click", (e) => {
    if (!outside || !beyond(e) || "edited" in dialog.dataset) return;
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  });
}
function bind() {
  $("fly").onclick = () => start(false);
  $("stop").onclick = () => finish();
  $("demo").onclick = () => start(true);
  bindLessons();
  $("pace").onclick = () => {
    slow = !slow;
    text("pace", slow ? "0.5×" : "1×");
    $("pace").setAttribute("aria-pressed", String(slow));
    $("pace").title = slow ? "Normal speed (L)" : "Half speed (L)";
  };
  $("view").onclick = () => {
    fpv = !fpv;
  };
  $("guides").onclick = () => {
    guides = !guides;
  };
  $("menu").onclick = reset;
  $("reset").onclick = restart;
  $("again").onclick = () => {
    $("summary").close();
    phase = "idle";
    start(false);
    if (phase === "idle") {
      const warning = notice;
      reset();
      notice = warning;
    }
  };
  $("replay").onclick = () => playback(0);
  $("focus").onclick = () => playback(Math.max(0, focus - 1 / DT), true);
  $("pause").onclick = () => {
    paused = !paused;
  };
  $("seek").oninput = () => {
    paused = true;
    cursor = +$("seek").value;
    time = (cursor - 1) * DT;
    f = samples[cursor - 1].f;
  };
  $("export").onclick = download;
  $("summary").oncancel = (e) => {
    e.preventDefault();
    reset();
  };
  $("help").onclick = () => $("guide").showModal();
  $("pad").onclick = () => {
    notice = "";
    $("radio").showModal();
    pad.update();
  };
  document.querySelectorAll(".close").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  document.querySelectorAll("dialog").forEach(dismissable);
  $("audio").onclick = async () => {
    if (!ctx) {
      ctx = new AudioContext();
      audioTime = 0;
      await ctx.resume();
    } else {
      await ctx.close();
      ctx = null;
    }
    $("audio").title = ctx ? "Sound off" : "Sound on";
    $("audio").setAttribute("aria-pressed", String(!!ctx));
  };
  $("full").onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  $("full").hidden = !document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", () => {
    $("full").title = document.fullscreenElement ? "Exit full screen" : "Full screen";
    $("full").setAttribute("aria-label", $("full").title);
  });
  $("hud").onclick = () => setClean(!$("sim").classList.contains("clean"));
  const shared = { KeyL: "pace" };
  const before = {
    ...shared,
    Space: "fly",
    KeyD: "demo",
    KeyH: "help",
    KeyJ: "pad",
    KeyK: "quadButton",
    KeyT: "markers",
  };
  const during = {
    ...shared,
    Space: "stop",
    KeyG: "guides",
    KeyC: "view",
    KeyU: "hud",
    KeyR: "reset",
    KeyT: "markers",
  };
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const code = event.code;
    if ($("summary").open && !event.repeat) {
      if (code === "KeyP") $("replay").click();
      if (code === "KeyB" && focus >= 0) $("focus").click();
      if (code === "KeyR") restart();
      if (code === "KeyM") reset();
      return;
    }
    if (modal()) return;
    if (phase === "idle") {
      if (/^Digit[1-5]$/.test(code)) {
        if (!event.repeat) choose(ids[Number(code.at(-1)) - 1]);
        return;
      }
      if (code === "KeyM") $("lessonCards").querySelector('[aria-pressed="true"]').focus();
      if (code === "BracketLeft" || code === "BracketRight") settings.adjustTilt(code === "BracketLeft" ? -2 : 2);
      if (event.target.matches('input[type="checkbox"]') && code === "Space") return;
    }
    if (code === "Escape") setClean(false);
    if (phase !== "idle" && code === "KeyM" && !event.repeat) {
      reset();
      return;
    }
    if (phase === "replay" && code === "KeyB" && focus >= 0 && !event.repeat) {
      $("focus").click();
      return;
    }
    if (phase === "replay" && code === "KeyP" && !event.repeat) {
      review();
      return;
    }
    if (event.target.matches('input[type="range"]:enabled') && code.startsWith("Arrow")) return;
    const button = (phase === "idle" ? before : during)[code];
    if (button || (phase !== "idle" && code.startsWith("Arrow"))) event.preventDefault();
    keys.add(code);
    if (!event.repeat && button && !$(button).hidden) $(button).click();
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  function leave() {
    keys.clear();
    if (phase === "flight" && !auto) finish("The window lost focus. Flight stopped.");
  }
  window.addEventListener("blur", leave);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leave();
    last = performance.now();
  });
}
try {
  draw = createScene($("scene"));
  physics = await hangar.boot();
  reset();
  bind();
  $("led").classList.add("live");
  $("fly").disabled = $("demo").disabled = false;
  requestAnimationFrame(tick);
} catch (err) {
  fail(err);
}
function fail(err) {
  setClean(false);
  $("led").classList.remove("live");
  $("fly").disabled = $("demo").disabled = true;
  text("status", "Error");
  const message = "Check WebGL 2 and WebAssembly and reload the page. " + err.message;
  text("hint", message);
  text("preflight", message);
  console.error(err);
}
