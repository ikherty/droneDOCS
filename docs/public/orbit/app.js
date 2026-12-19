// SPDX-License-Identifier: GPL-3.0-or-later
import { createPhysics, DT, zero } from "./physics.js";
import { createScene } from "./scene.js";
import { metrics, Coach, clamp } from "./trainer.js";
import { demo } from "./acro-pilot.js";
import { AcroCoach } from "./acro-coach.js";
import { lessons } from "./lessons.js";
import { radio } from "./radio.js";
import { findCorrection, record, telemetry } from "./replay.js";

const $ = (id) => document.getElementById(id);
const text = (id, msg) => {
  if ($(id).textContent !== msg) $(id).textContent = msg;
};
const keys = new Set(),
  pad = radio(),
  sticks = document.querySelectorAll(".sticks i");
let physics,
  draw,
  f,
  controls = zero,
  slow = false,
  tilt = 18,
  fpv = false,
  guides = true;
let phase = "idle",
  coach,
  samples = [],
  time = 0,
  cursor = 0,
  focus = 0,
  gas = 0,
  notice = "";
let auto = false,
  armed = false,
  ctx,
  audioTime = 0,
  paused = false;
const modal = () => document.querySelector("dialog[open]");
const ids = Object.keys(lessons);
const requestedCourse = () => {
  const name = location.hash.slice(1);
  return ids.includes(name) ? name : "orbit";
};
let course = requestedCourse();
const isOrbit = () => course === "orbit";

function showLesson() {
  const lesson = lessons[course];
  const loop = course === "powerloop";
  text("title", lesson.name);
  text("guideTitle", lesson.name);
  $("steps").replaceChildren(
    ...lesson.steps.map((step) => {
      const li = document.createElement("li");
      li.textContent = step;
      return li;
    }),
  );
  $("lapGoal").hidden = !isOrbit();
  text("turnLabel", isOrbit() ? "Радиус" : loop ? "Петля" : "Крен");
  text("turnGoal", isOrbit() ? " / 5 м" : course === "split" ? " / 180°" : " / 360°");
  text("speedGoal", isOrbit() ? " / 4 м/с" : " м/с");
  text("aimLabel", { orbit: "Цель", roll: "Курс", split: "Разворот", powerloop: "Пролёты" }[course]);
  for (const card of document.querySelectorAll("[data-course]")) {
    card.setAttribute("aria-pressed", String(card.dataset.course === course));
  }
}

function choose(id) {
  if (phase !== "idle") return;
  $("lessons").close();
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
    name.textContent = lessons[id].name;
    const goal = document.createElement("span");
    goal.textContent = lessons[id].goal;
    card.append(shortcut, name, goal);
    card.onclick = () => choose(id);
  }
  $("choose").onclick = () => {
    $("lessons").showModal();
    $("lessonCards").querySelector('[aria-pressed="true"]').focus();
  };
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
  f = physics.reset(course);
  coach = isOrbit() ? new Coach() : new AcroCoach(course);
  showLesson();
  samples = [];
  cursor = 0;
  time = 0;
  phase = "idle";
  notice = "";
  fpv = false;
  auto = false;
  $("tilt").value = tilt;
  controls = zero;
}
function start(isDemo) {
  if (!physics || modal()) return;
  if (phase !== "idle") {
    finish();
    return;
  }
  const hadPad = pad.connected;
  const input = pad.read();
  if (!isDemo && hadPad && !input) {
    setClean(false);
    notice = "Пульт отключён. Подключи его заново.";
    return;
  }
  if (!isDemo && input && input[2] > 0.03) {
    setClean(false);
    notice = "Опусти газ до минимума";
    return;
  }
  reset();
  auto = isDemo;
  $("tilt").value = auto ? 18 : tilt;
  phase = "flight";
  fpv = !auto;
  last = performance.now();
  if (ctx) ctx.resume();
}
function review() {
  phase = "review";
  fpv = false;
  cursor = samples.length;
  if (cursor) f = samples[cursor - 1].f;
  const completed = isOrbit() ? coach.laps >= 2 : coach.completed;
  const lesson = lessons[course];
  const result = isOrbit() ? coach.laps.toFixed(2) + " КРУГА" : completed ? "ЗАЧЁТ" : "ПОПЫТКА";
  text("result", (auto ? "ДЕМО" : "ПОЛЁТ") + "   /   " + result);
  text(
    "points",
    completed || coach.time || coach.stage
      ? lesson.name + " · " + Math.round(coach.score) + " / 100"
      : "Попробуй ещё раз",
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
  const correction = findCorrection(samples, DT);
  const entry = samples.findIndex((s) => s.stage > 0 || s.laps > 0);
  focus = auto ? entry : correction >= 0 ? correction : notice ? samples.length - 1 : entry;
  $("focus").hidden = focus < 0;
  text("focus", !auto && correction >= 0 ? "К ошибке" : notice ? "К остановке" : "К трюку");
  text(
    "advice",
    notice ||
      (focus >= 0 && (auto || correction >= 0)
        ? (auto ? "Вход в трюк" : "Подсказка") + " · " + (focus * DT).toFixed(1) + " с · " + samples[focus].hint
        : completed
        ? "Упражнение пройдено. Попробуй без подсказок."
        : samples.at(-1)?.hint || lesson.steps[0]),
  );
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
  $("summary").close();
  phase = "replay";
  paused = false;
  $("seek").max = samples.length;
  cursor = at + 1;
  time = at * DT;
  fpv = onboard;
  f = samples[at].f;
}
function download() {
  const data = telemetry(samples, DT, auto ? 18 : tilt, course);
  const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = course + "-" + Date.now() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function flyTick() {
  time += DT;
  if (auto) controls = demo(course, f, samples.length * DT);
  else if (pad.connected) {
    const value = pad.read();
    if (!value) {
      finish("Связь с пультом потеряна");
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
      keys.has("KeyX") ? 0.015 : keys.has("KeyZ") ? 0.5 : gas,
      axis("KeyE", "KeyQ") * 0.22,
    ];
  }
  // The first arm packet must have zero thrust. Record exactly what was sent.
  if (!armed) controls = zero;
  f = physics.step(controls, true);
  if (!f.armed) {
    if (armed || time > 1.5) finish(armed ? "Моторы остановлены" : "Запуск заблокирован · " + physics.reason());
    return;
  }
  armed = true;
  if (!f.acro) return finish("Контроллер вышел из Acro. Перезапусти симулятор.");
  if (isOrbit()) coach.update(metrics(f, auto ? 18 : tilt), DT);
  else coach.update(f, controls, DT);
  samples.push(record(f, controls, coach));
  cursor = samples.length;
  const [x, h, z] = f.pose;
  const distance = Math.hypot(x, isOrbit() ? z + 5 : z);
  if (coach.failed) finish(coach.failed);
  else if (f.crashed) finish("Авария. Попробуй начать ещё раз.");
  else if (time >= 300) finish("Прошло пять минут. Посмотри повтор или начни новую попытку.");
  else if (coach.completed || coach.laps >= 2 || (auto && time > 35)) finish();
  else if (distance > 34 || h > 50 || h < -0.5) finish("За пределами площадки. Вернись на старт.");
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
  if (phase === "idle") return "Готов";
  if (phase === "review") return "Разбор";
  if (phase === "replay") return paused ? "Пауза" : "Повтор ×0.65";
  if (auto) return "Демо";
  return armed ? "В полёте" : "Старт";
}

function render() {
  const panel = $("sim");
  if (panel.dataset.phase !== phase) panel.dataset.phase = phase;
  const idle = phase === "idle",
    replaying = phase === "replay";
  const sample = samples[Math.max(0, cursor - 1)],
    m = metrics(f, auto ? 18 : tilt);
  const [r, p, t, y] = idle ? controls : sample?.input || zero;
  const place = (dot, x, y) => {
    dot.style.left = 50 + x * 44 + "%";
    dot.style.top = 50 - y * 44 + "%";
  };
  place(sticks[0], y, 2 * t - 1);
  place(sticks[1], r, p);
  const progress = sample?.progress || 0;
  const loop = course === "powerloop";
  const heightTarget = sample?.target ?? lessons[course].entry;
  text("height", m.h.toFixed(1));
  text("altGoal", loop && sample?.gates === 1 ? " м" : " / " + heightTarget + " м");
  if (isOrbit()) {
    text("radius", m.r.toFixed(1));
    text("speed", Math.abs(m.speed) < 0.05 ? "0.0" : m.speed.toFixed(1));
    text("aim", Math.round(m.aim) + "°");
    text("laps", (sample?.laps || 0).toFixed(2));
  } else {
    text("radius", Math.round((loop ? sample?.pull : sample?.roll) || 0) + "°");
    text("speed", Math.hypot(m.vx, m.vz).toFixed(1));
    text("aim", loop ? (sample?.gates || 0) + " / 2" : Math.round(sample?.turn || 0) + "°");
    text("laps", Math.round(progress * 100) + "%");
  }
  text("throttle", Math.round(t * 100) + "%");
  text("score", sample?.score ? String(Math.round(sample.score)) : "—");
  $("progress").style.width = progress * 100 + "%";
  text("status", flightStatus());
  text("battery", f.voltage.toFixed(1) + " V");
  text("degrees", (auto ? 18 : tilt) + "°");
  text("padLabel", pad.connected ? "USB" : "Пульт USB");
  $("pad").classList.toggle("connected", pad.connected);
  $("pace").hidden = replaying;
  text("viewLabel", fpv ? "FPV" : "Обзор");
  text("flyLabel", idle ? "Начать полёт" : replaying ? "К разбору" : "Стоп");
  $("choose").hidden = $("demo").hidden = !idle;
  $("pause").hidden = $("scrub").hidden = !replaying;
  if (replaying) {
    text("pause", paused ? "Дальше" : "Пауза");
    $("seek").value = cursor;
    text("clock", ((cursor - 1) * DT).toFixed(1) + " с");
  }
  for (const id of ["tilt", "pad", "help"]) $(id).disabled = !idle;
  $("guides").setAttribute("aria-pressed", String(guides));
  $("cross").hidden = !fpv;
  const warning = notice || (pad.connected && t > 0.03 ? "Опусти газ до минимума" : "");
  text("hint", idle ? warning : guides ? sample?.hint || "Включаем моторы…" : "");
  draw(f, fpv, guides, auto ? 18 : tilt, samples, cursor, course);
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
    const had = pad.connected;
    controls = pad.read() || zero;
    if (had && !pad.connected) notice = "Пульт отключён · выбрана клавиатура";
    if (notice === "Опусти газ до минимума" && pad.connected && controls[2] <= 0.03) notice = "";
  }
  render();
}
function setClean(clean) {
  $("sim").classList.toggle("clean", clean);
  $("hud").title = clean ? "Показать интерфейс (U)" : "Скрыть интерфейс (U)";
  $("hud").setAttribute("aria-label", $("hud").title);
  $("hud").setAttribute("aria-pressed", String(clean));
}
function bind() {
  $("fly").onclick = () => start(false);
  $("demo").onclick = () => start(true);
  bindLessons();
  $("pace").onclick = () => {
    slow = !slow;
    text("pace", slow ? "0,5×" : "1×");
    $("pace").setAttribute("aria-pressed", String(slow));
    $("pace").title = slow ? "Обычная скорость (L)" : "Замедление вдвое (L)";
  };
  $("view").onclick = () => {
    fpv = !fpv;
  };
  $("tilt").oninput = () => {
    tilt = +$("tilt").value;
  };
  $("guides").onclick = () => {
    guides = !guides;
  };
  $("again").onclick = $("reset").onclick = reset;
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
  $("summary").oncancel = reset;
  $("help").onclick = () => $("guide").showModal();
  $("pad").onclick = () => {
    notice = "";
    $("radio").showModal();
    pad.update();
  };
  document.querySelectorAll(".close").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  $("audio").onclick = async () => {
    if (!ctx) {
      ctx = new AudioContext();
      audioTime = 0;
      await ctx.resume();
    } else {
      await ctx.close();
      ctx = null;
    }
    $("audio").title = ctx ? "Выключить звук" : "Включить звук";
    $("audio").setAttribute("aria-pressed", String(!!ctx));
  };
  $("full").onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  $("full").hidden = !document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", () => {
    $("full").title = document.fullscreenElement ? "Выйти из полноэкранного режима" : "На весь экран";
    $("full").setAttribute("aria-label", $("full").title);
  });
  $("hud").onclick = () => setClean(!$("sim").classList.contains("clean"));
  const shortcuts = {
    Space: "fly",
    KeyD: "demo",
    KeyR: "reset",
    KeyH: "help",
    KeyG: "guides",
    KeyC: "view",
    KeyM: "choose",
    KeyL: "pace",
    KeyJ: "pad",
    KeyU: "hud",
  };
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const code = event.code;
    if ($("summary").open && !event.repeat) {
      if (code === "KeyP") $("replay").click();
      if (code === "KeyB" && focus >= 0) $("focus").click();
      if (code === "KeyR") reset();
      return;
    }
    if (phase === "idle" && (!modal() || $("lessons").open) && /^Digit[1-4]$/.test(code)) {
      if (!event.repeat) choose(ids[Number(code.at(-1)) - 1]);
      return;
    }
    if (modal()) return;
    if (code === "Escape") setClean(false);
    if (phase === "replay" && code === "KeyP" && !event.repeat) {
      review();
      return;
    }
    if (phase === "idle" && (code === "BracketLeft" || code === "BracketRight")) {
      tilt = clamp(tilt + (code === "BracketLeft" ? -2 : 2), 0, 55);
      $("tilt").value = tilt;
      return;
    }
    if (event.target.matches('input[type="range"]:enabled') && code.startsWith("Arrow")) return;
    if (shortcuts[code] || code.startsWith("Arrow")) event.preventDefault();
    keys.add(code);
    if (event.repeat) return;
    const button = $(shortcuts[code]);
    if (button && !button.hidden) button.click();
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  function leave() {
    keys.clear();
    if (phase === "flight" && !auto) finish("Окно потеряло фокус. Полёт остановлен.");
  }
  window.addEventListener("blur", leave);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leave();
    last = performance.now();
  });
}
try {
  draw = createScene($("scene"));
  physics = await createPhysics();
  reset();
  bind();
  $("led").classList.add("live");
  $("choose").disabled = $("fly").disabled = $("demo").disabled = false;
  requestAnimationFrame(tick);
} catch (err) {
  fail(err);
}
function fail(err) {
  setClean(false);
  $("led").classList.remove("live");
  $("choose").disabled = $("fly").disabled = $("demo").disabled = true;
  text("status", "Ошибка");
  text("hint", "Проверь WebGL 2 и WebAssembly и обнови страницу. " + err.message);
  console.error(err);
}
