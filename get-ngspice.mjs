#!/usr/bin/env node
/**
 * Copies the circuits of the Moodle plugin filter_ngspice to static/ngspice, so that they work without Moodle.
 *
 *   node scripts/get-ngspice.mjs [--ref main] [--from FOLDER] [--samples docs/ngspice] [--lang pt_br]
 *
 * --ref      branch or tag of moodle-filter_ngspice
 * --from     a local copy of the plugin, instead of downloading it
 * --samples  also copies the sample pages to this folder of the site
 * --lang     language of the sample pages: pt_br or en
 *
 * Needs git, and chart.js in node_modules.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const REPO = "https://github.com/AdrianoRuseler/moodle-filter_ngspice";
const { values: options } = parseArgs({
  options: {
    ref: { type: "string", default: "main" },
    from: { type: "string" },
    samples: { type: "string" },
    lang: { type: "string", default: "pt_br" },
  },
});

const out = path.resolve("static/ngspice");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ngspice-"));
try {
  let from = options.from;
  if (!from) {
    from = path.join(temp, "plugin");
    execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", options.ref, REPO, from], { stdio: "inherit" });
  }
  const read = (name) => fs.readFileSync(path.join(from, name), "utf8");

  // The texts of the plugin: $string['run'] = 'Run simulation';
  const texts = (lang) =>
    Object.fromEntries(
      [...read(`lang/${lang}/filter_ngspice.php`).matchAll(/^\$string\['([^']+)'\]\s*=\s*'((?:[^'\\]|\\.)*)';/gm)].map(
        ([, key, text]) => [key, text.replace(/\\(['\\])/g, "$1")],
      ),
    );
  const strings = {
    en: { ...texts("en"), decsep: ".", listsep: "," },
    pt: { ...texts("pt_br"), decsep: ",", listsep: ";" },
  };

  // The modules of the plugin stay as they are. Each gets its own define() and require(), so that nothing is global.
  const modules = fs
    .readdirSync(path.join(from, "amd/src"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => `(function(define) {\n${read(`amd/src/${name}`)}\n})(defineAs("filter_ngspice/${name.slice(0, -3)}"));`);

  const bundle = `// Made by scripts/get-ngspice.mjs from ${REPO} (GPL 3 or later). Do not edit.
(() => {
const base = new URL(".", document.currentScript.src).href;
const STRINGS = ${JSON.stringify(strings)};
const made = {};
const waiting = {};
const defineAs = (name) => (needs, make) => { waiting[name] = {needs, make}; };
const load = (name) => {
    if (!(name in made)) {
        const {needs, make} = waiting[name];
        made[name] = make(...needs.map(load));
    }
    return made[name];
};
// Chart.js and Tabulator put themselves in window when there is no module loader.
const script = (src, name) => new Promise((resolve, reject) => {
    const node = document.createElement("script");
    node.src = src;
    node.onload = () => resolve(window[name]);
    node.onerror = () => reject(new Error("Could not load " + src));
    document.head.append(node);
});
const require = ([name], resolve, reject) =>
    (name === "core/chartjs" ? script(base + "chart.umd.js", "Chart") : script(name, "Tabulator")).then(resolve, reject);
made["core/str"] = {get_strings: async(list) => {
    const texts = STRINGS[document.documentElement.lang.slice(0, 2)] || STRINGS.en;
    return list.map(({key}) => texts[key] ?? STRINGS.en[key] ?? key);
}};
${modules.join("\n")}
window.filterNgspice = {init: () => load("filter_ngspice/viewer").init(base + "worker.js")};
})();
`;

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "ngspice-viewer.js"), bundle);
  fs.copyFileSync(path.join(from, "styles.css"), path.join(out, "styles.css"));
  fs.copyFileSync(path.join(from, "LICENSE"), path.join(out, "LICENSE"));
  fs.copyFileSync(path.join(from, "vendor/worker.js"), path.join(out, "worker.js"));
  for (const folder of ["ngspice", "tabulator"]) {
    fs.cpSync(path.join(from, "vendor", folder), path.join(out, folder), { recursive: true });
  }
  const chart = ["chart.umd.min.js", "chart.umd.js"].map((name) => path.resolve("node_modules/chart.js/dist", name)).find(fs.existsSync);
  if (!chart) {
    throw new Error("chart.js is missing: run npm install chart.js");
  }
  fs.copyFileSync(chart, path.join(out, "chart.umd.js"));

  if (options.samples) {
    fs.cpSync(path.join(from, options.lang === "en" ? "samples" : `samples/${options.lang}`), options.samples, {
      recursive: true,
      filter: (name) => options.lang !== "en" || !name.includes("pt_br"),
    });
    // Links to pages that are not copied, such as those in the other language, go to the plugin.
    const index = path.join(options.samples, "README.md");
    const page = `${REPO}/blob/${options.ref}/samples/`;
    fs.writeFileSync(index, fs.readFileSync(index, "utf8").replaceAll("](../README.md)", `](${page}README.md)`)
      .replaceAll("](pt_br/README.md)", `](${page}pt_br/README.md)`));
  }
  console.log(`filter_ngspice ${/release\s*=\s*'([^']+)'/.exec(read("version.php"))?.[1]} is in static/ngspice`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
