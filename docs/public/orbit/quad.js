// SPDX-License-Identifier: GPL-3.0-or-later
// Quad choice and Betaflight settings: `diff all` import, the CLI and the
// Configurator over a relay (configurator.js).
import { createPhysics, defaultQuad, referenceHover, trainerSwitches } from "./physics.js";
import { configurator, configuratorLink } from "./configurator.js";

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
    if (value == null) localStorage.removeItem("orbit-lab:" + key);
    else localStorage.setItem("orbit-lab:" + key, JSON.stringify(value));
  } catch {
    // Private browsing may keep settings for this session only.
  }
}
const readOnly = new Set(["get", "diff", "dump", "status", "help", "version", "tasks"]);
// Commands that only print need no save and no snapshot.
export const changesConfig = (text) =>
  text
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0].toLowerCase())
    .some((cmd) => cmd && !cmd.startsWith("#") && !readOnly.has(cmd));

// A few classes that fly clearly differently, out of libfpv's presets.
export const lineup = [
  {
    file: "betafpv-air65-ii",
    name: "Tiny whoop",
    about: "65 mm, ducted props. Slow and forgiving, for flying indoors.",
  },
  { file: "skydart350", name: "3.5″", about: "Light and nimble. Shrugs off crashes." },
  { file: defaultQuad, name: "5″ Freestyle", about: "The most common class. The coach and demos are tuned on it." },
  { file: "propeater-5", name: "5″ Racer", about: "Lighter and sharper than the freestyler, built for speed." },
];
const empty = "Paste the output of diff all or CLI commands.",
  cliError = "Betaflight did not run the commands.",
  importError = "Could not import the diff. Paste the output of diff all or dump.",
  demoWarning = "Demos are tuned on the 5″ Freestyle and may miss a trick on this quad.";
const bfKey = (config) => "betaflight:" + config.file;

// `host`: { idle(), flying(), physics (get/set), rates(profile) } from app.js.
// Setting physics resets the trainer, so it waits until no flight or review runs.
export function garage(host) {
  // Saved as { file }. A quad that left the lineup falls back to the default.
  const saved = read("quad");
  // Custom builds are gone. Their Betaflight tune moves to the frame they were
  // based on, unless that frame has its own.
  if (saved?.json && read("betaflight:custom:" + saved.file) && !read("betaflight:" + saved.file)) {
    store("betaflight:" + saved.file, read("betaflight:custom:" + saved.file));
    store("betaflight:custom:" + saved.file, null);
  }
  let config = { file: lineup.some((q) => q.file === saved?.file) ? saved.file : defaultQuad };
  let catalog,
    tab = null,
    gas = 1;

  async function build(next) {
    const betaflight = read(bfKey(next)) ?? "";
    const physics = await createPhysics({ preset: next.file, betaflight });
    return { physics, betaflight };
  }
  function measure(physics, next, betaflight) {
    // The guide was tuned on the default quad with libfpv's settings.
    gas = next.file === defaultQuad && !betaflight ? 1 : physics.hover() / referenceHover;
  }
  function name() {
    return lineup.find((q) => q.file === config.file).name;
  }
  function labels() {
    const own = !!read(bfKey(config));
    $("quadLabel").textContent = name() + (own ? " · BF" : "");
    $("briefQuad").textContent = name();
    $("bfState").textContent = "· " + (own ? "Your settings" : "Preset settings");
  }
  function cards() {
    for (const card of $("quadCards").children) card.setAttribute("aria-pressed", String(card.value === config.file));
  }
  function note(message, warn = false) {
    $("quadNote").textContent = message;
    $("quadNote").classList.toggle("warn", warn);
  }
  function hoverNote() {
    const hover = "Hover throttle about " + Math.round(gas * referenceHover * 100) + "%.";
    return gas === 1 ? hover : hover + " " + demoWarning;
  }
  function output(text) {
    $("cliOutput").textContent = text;
    $("cliOutput").scrollTop = 0;
  }
  // After Betaflight changed: keep a snapshot for the next visit, take over
  // the rates the trainer can edit and rescale the guide's throttle.
  function settle(physics, report) {
    // Applied: a click beside the dialog may close it again.
    delete $("quad").dataset.edited;
    const lines = [report.trim()];
    const snapshot = physics.cli("diff all");
    if (snapshot) store(bfKey(config), snapshot);
    const rates = physics.rates();
    if (rates) {
      host.rates(rates);
      lines.push("Rates moved to “Rates and camera”: " + $("profileLabel").textContent + ".");
    } else lines.push("The trainer does not support the rates in this diff and kept the previous ones.");
    measure(physics, config, snapshot);
    lines.push(
      "Mode switches replaced with the trainer's: ARM on AUX1, Air Mode on AUX5. The trainer always flies Acro.",
      hoverNote(),
    );
    labels();
    // In flight or review the Configurator may disconnect; the next start resets anyway.
    if (host.idle()) host.physics = physics;
    output(lines.filter(Boolean).join("\n\n"));
  }
  const busy = () => {
    if (!host.idle()) output("Stop the flight first.");
    else if (link.state === "linked") output("Disconnect the Configurator first.");
    else return false;
    return true;
  };
  const link = configurator({
    get physics() {
      return host.physics;
    },
    flying: () => host.flying(),
    status(text, state, address) {
      $("cfgStatus").textContent = text;
      $("cfgConnect").textContent = state === "off" ? "Open Betaflight Configurator" : "Disconnect";
      $("cfgConnect").classList.toggle("primary", state === "off");
      $("cfgRoom").hidden = !address;
      $("cfgAddress").textContent = address ?? "";
      if (address) $("cfgOpen").href = configuratorLink(address);
      // The tab opened on the click gets the link once the room is ready.
      if (address && tab) tab.location = configuratorLink(address);
      else if (state === "off") tab?.close();
      if (address || state === "off") tab = null;
    },
    // The Configurator may have changed modes and saved anything: keep what
    // Betaflight has now, with the trainer's own switches.
    closed(physics) {
      if (physics !== host.physics) return;
      physics.cli(trainerSwitches);
      settle(physics, "The Configurator disconnected. Betaflight's settings are saved in this browser for this quad.");
    },
  });

  async function swap(next, message) {
    for (const card of $("quadCards").children) card.disabled = true;
    note("Building the quad…");
    try {
      const { physics, betaflight } = await build(next);
      config = next;
      store("quad", next.file === defaultQuad ? null : next);
      measure(physics, next, betaflight);
      host.physics = physics;
      labels();
      note(message ?? hoverNote(), gas !== 1);
    } catch (error) {
      note("Could not build the quad: " + error.message, true);
    } finally {
      const lost = !$("quad").contains(document.activeElement);
      for (const card of $("quadCards").children) card.disabled = false;
      cards();
      // Disabling the cards dropped keyboard focus: give it back.
      if (lost && $("quad").open) $("quadCards").querySelector("[aria-pressed=true]").focus();
    }
  }

  function bind() {
    $("quadCards").replaceChildren(
      ...lineup.map((q) => {
        const card = document.createElement("button");
        const title = document.createElement("strong");
        const about = document.createElement("span");
        card.value = q.file;
        title.textContent = q.name;
        about.textContent = q.about;
        card.append(title, about);
        card.onclick = () => {
          if (q.file !== config.file && !busy()) swap({ file: q.file });
        };
        return card;
      }),
    );
    $("quadButton").onclick = () => {
      cards();
      note(hoverNote(), gas !== 1);
      labels();
      $("quad").showModal();
    };
    $("importDiff").onclick = () => {
      const text = $("cliInput").value;
      if (busy()) return;
      if (!text.trim()) return output(empty);
      const report = host.physics.importDiff(text);
      if (report === null) return output(importError);
      // libfpv lists switches to flip on the radio. The trainer sets its own.
      const kept = report.replace(/\nSwitches moved[^]*?\n\n/, "\n");
      settle(host.physics, "Diff imported and saved in this browser for this quad.\n\n" + kept);
    };
    $("runCli").onclick = () => {
      const text = $("cliInput").value;
      if (busy()) return;
      if (!text.trim()) return output(empty);
      const physics = host.physics;
      // One command at a time, echoed as in Betaflight's CLI: its replies do
      // not always end the line. Betaflight skips text after #.
      let result = "";
      for (const command of text.split("\n").map((line) => line.replace(/#.*/, "").trim())) {
        if (!command) continue;
        const reply = physics.cli(command);
        if (reply === null) return output(result + cliError);
        result += "# " + command + "\n" + reply.replace(/\r/g, "").trimEnd() + "\n";
      }
      if (!result) return output(empty);
      if (!changesConfig(text)) return output(result);
      physics.cli(trainerSwitches);
      settle(physics, result + "\nCommands run and saved in this browser for this quad.");
    };
    $("cfgConnect").onclick = () => {
      if (link.state !== "off") return link.disconnect();
      // Open the tab within the click, or the browser blocks it as a pop-up.
      tab = window.open("", "_blank");
      if (tab) tab.opener = null;
      link.connect();
    };
    addEventListener("pagehide", () => link.leave());
    $("showDiff").onclick = () => {
      if (!busy()) output(host.physics.cli("diff all") ?? cliError);
    };
    $("resetBf").onclick = async () => {
      if (busy()) return;
      store(bfKey(config), null);
      const done = "Betaflight settings reset to the preset.";
      await swap(config, done);
      output(done);
    };
  }

  return {
    // The saved quad, or the default if it no longer builds.
    async boot() {
      let result;
      try {
        result = await build(config);
      } catch (error) {
        // Fly the default this time; the saved quad stays for the next visit.
        console.warn(error);
        config = { file: defaultQuad };
        result = await build(config);
      }
      catalog = result.physics.catalog();
      if (!catalog.quads.some((q) => q.file === config.file)) config = { file: defaultQuad };
      measure(result.physics, config, result.betaflight);
      labels();
      bind();
      return result.physics;
    },
    get gas() {
      return gas;
    },
    get name() {
      return name();
    },
  };
}
