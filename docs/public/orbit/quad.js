// SPDX-License-Identifier: GPL-3.0-or-later
// Quad choice, custom parts and Betaflight settings: the CLI, `diff all`
// import and the Configurator over a relay (configurator.js).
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

const grams = (kg) => Math.round(kg * 1000);
const empty = "Paste the output of diff all or CLI commands.",
  cliError = "Betaflight did not run the commands.",
  importError = "Could not import the diff. Paste the output of diff all or dump.",
  demoWarning =
    "The demos and hints are tuned on the Freestyler 5″. On another quad the coach rescales throttle to its hover point but may not manage the trick.";
const bfKey = (config) => "betaflight:" + (config.json ? "custom:" : "") + config.file;

// `host`: { idle(), flying(), physics (get/set), rates(profile) } from app.js.
// Setting physics resets the trainer, so it waits until no flight or review runs.
export function garage(host) {
  let config = read("quad");
  if (!config?.file) config = { file: defaultQuad };
  let catalog,
    gas = 1;

  async function build(next) {
    const betaflight = read(bfKey(next)) ?? "";
    const physics = await createPhysics({ preset: next.file, json: next.json, tune: next.tune, betaflight });
    return { physics, betaflight };
  }
  function measure(physics, next, betaflight) {
    // The guide was tuned on the default quad with libfpv's settings.
    gas = next.file === defaultQuad && !next.json && !betaflight ? 1 : physics.hover() / referenceHover;
  }
  function base() {
    return catalog.quads.find((q) => q.file === config.file) ?? catalog.quads.find((q) => q.file === defaultQuad);
  }
  function name() {
    const preset = base()?.json.name ?? "Freestyler 5″";
    return config.json ? "Custom · based on " + preset : preset;
  }
  function labels() {
    const own = !!read(bfKey(config));
    $("quadLabel").textContent = name() + (own ? " · BF" : "");
    $("briefQuad").textContent = name();
    $("bfState").textContent = "· " + (own ? "Your settings" : "Preset settings");
  }
  function option(select, items, value) {
    select.replaceChildren(...items.map((item) => new Option(item.name, item.name)));
    select.value = value;
  }
  function draft() {
    const preset = catalog.quads.find((q) => q.file === $("quadPreset").value);
    const parts = {
      motor: $("quadMotor").value,
      propeller: $("quadProp").value,
      battery: $("quadBattery").value,
      mass: $("quadMass").valueAsNumber / 1000,
    };
    const { json } = preset;
    const same =
      parts.motor === json.motor &&
      parts.propeller === json.propeller &&
      parts.battery === json.battery &&
      grams(parts.mass) === grams(json.mass);
    if (same) return { file: preset.file };
    return { file: preset.file, json: { ...json, ...parts, name: "Orbit Lab custom" }, tune: preset.tune };
  }
  function specs() {
    const find = (kind, value) => catalog[kind].find((c) => c.name === value);
    const motor = find("motor", $("quadMotor").value),
      prop = find("propeller", $("quadProp").value),
      battery = find("battery", $("quadBattery").value);
    const frame = $("quadMass").valueAsNumber / 1000 || 0;
    const total = frame + 4 * (motor?.mass ?? 0) + 4 * (prop?.mass ?? 0) + (battery?.mass ?? 0);
    const parts = [motor?.name, prop?.name, battery?.name].map((part) => part ?? "—");
    $("quadSpecs").textContent = "≈ " + [grams(total) + " g", ...parts].join(" · ");
  }
  function choose(file, parts = null) {
    const preset = catalog.quads.find((q) => q.file === file) ?? base();
    $("quadPreset").value = preset.file;
    $("quadAbout").textContent = preset.json.description ?? "";
    const json = { ...preset.json, ...parts };
    option($("quadMotor"), catalog.motor, json.motor);
    option($("quadProp"), catalog.propeller, json.propeller);
    option($("quadBattery"), catalog.battery, json.battery);
    $("quadMass").value = grams(json.mass);
    $("quadParts").open = !!parts;
    specs();
  }
  function note(message, warn = false) {
    $("quadNote").textContent = message;
    $("quadNote").classList.toggle("warn", warn);
  }
  function hoverNote() {
    const hover = "Hover throttle about " + Math.round(gas * referenceHover * 100) + "%.";
    return gas === 1 && !config.json ? hover : hover + " " + demoWarning;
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
      $("cfgState").textContent = state === "linked" ? "· Connected" : "";
      $("cfgConnect").textContent = state === "off" ? "Connect Configurator" : "Disconnect";
      $("cfgRoom").hidden = !address;
      $("cfgAddress").textContent = address ?? "";
      if (address) $("cfgOpen").href = configuratorLink(address);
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
    $("applyQuad").disabled = true;
    note("Building the quad…");
    try {
      const { physics, betaflight } = await build(next);
      config = next;
      store("quad", next.file === defaultQuad && !next.json ? null : next);
      measure(physics, next, betaflight);
      host.physics = physics;
      labels();
      note(message ?? hoverNote(), gas !== 1 || !!next.json);
    } catch (error) {
      note("Could not build the quad: " + error.message, true);
    } finally {
      $("applyQuad").disabled = false;
    }
  }

  function bind() {
    $("quadPreset").replaceChildren(...catalog.quads.map((q) => new Option(q.json.name, q.file)));
    $("quadPreset").onchange = () => choose($("quadPreset").value);
    for (const id of ["quadMotor", "quadProp", "quadBattery", "quadMass"]) $(id).oninput = specs;
    $("quadDefaults").onclick = () => choose(defaultQuad);
    $("quadForm").onsubmit = (e) => {
      e.preventDefault();
      if (!busy() && $("quadForm").reportValidity()) swap(draft());
    };
    $("quadButton").onclick = () => {
      choose(config.file, config.json);
      note(hoverNote(), gas !== 1 || !!config.json);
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
    $("cfgConnect").onclick = () => (link.state === "off" ? link.connect() : link.disconnect());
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
