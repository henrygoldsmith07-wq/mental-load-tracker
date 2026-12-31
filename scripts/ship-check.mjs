#!/usr/bin/env node
/**
 * Ship check — the scripted checklist every round runs before a PR opens
 * (Henry's software-factory rule, 31 Dec 2026: stop fixing the same misses
 * after they ship; one script runs the miss classes automatically).
 *
 * Each check is a miss class this repo has actually shipped:
 *   1. a component that exists but is never mounted anywhere;
 *   2. a hard-coded light surface (bg-white, bg-zinc-50, text-black …) that
 *      dark mode cannot repaint;
 *   3. a theme token pairing below WCAG AA.
 *
 * Run:  node scripts/ship-check.mjs   (exit 0 = ship, exit 1 = do not ship)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}

const LIGHT_SURFACE = /\b(bg-white|bg-zinc-50|bg-zinc-100|text-black)\b/;

function unmountedComponents(files, sources) {
  const componentFiles = files.filter((f) => f.startsWith("src/components/") && f.endsWith(".tsx"));
  const failures = [];
  for (const file of componentFiles) {
    const name = path.basename(file, ".tsx");
    const importPattern = new RegExp("from [\"'](@/components/" + name + "|\\./" + name + ")[\"']");
    const imported = files.some((other) => other !== file && importPattern.test(sources.get(other)));
    if (!imported) failures.push(file + ": never imported anywhere");
  }
  return failures;
}

function hardCodedLightSurfaces(files, sources) {
  const failures = [];
  for (const file of files) {
    if (!file.endsWith(".tsx")) continue;
    const lines = sources.get(file).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!LIGHT_SURFACE.test(line)) return;
      if (line.includes("dark:")) return;
      failures.push(file + ":" + (index + 1) + ": light surface without a dark: pair");
    });
  }
  return failures;
}

function relativeLuminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const PAIRS = [
  ["ink", "bg"],
  ["ink", "surface"],
  ["ink", "surface-2"],
  ["ink-2", "bg"],
  ["ink-2", "surface"],
  ["ink-3", "surface"],
  ["speak", "surface"],
  ["success", "surface"],
  ["review", "surface"],
  ["danger", "surface"],
  ["on-accent", "accent"],
  ["on-speak", "speak"],
];

function tokenBlock(css, selector) {
  const start = css.indexOf(selector);
  if (start < 0) return {};
  const end = css.indexOf("}", start);
  const block = css.slice(start, end);
  return Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]),
  );
}

function contrastFailures(sources) {
  const css = sources.get("src/app/le-studio.css");
  const themes = {
    light: tokenBlock(css, ":root {"),
    dark: tokenBlock(css, ':root[data-theme="dark"] {'),
  };
  const failures = [];
  for (const [theme, tokens] of Object.entries(themes)) {
    for (const [fg, bg] of PAIRS) {
      if (!tokens[fg] || !tokens[bg]) {
        failures.push(theme + ": missing token for " + fg + " on " + bg);
        continue;
      }
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      if (ratio < 4.5) {
        failures.push(theme + ": " + fg + " on " + bg + " is " + ratio.toFixed(2) + ":1, below AA 4.5");
      }
    }
  }
  return failures;
}

export function runShipCheck() {
  const files = walk("src");
  const sources = new Map(files.map((f) => [f, fs.readFileSync(path.join(root, f), "utf8")]));
  return {
    failures: [
      ...unmountedComponents(files, sources),
      ...hardCodedLightSurfaces(files, sources),
      ...contrastFailures(sources),
    ],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { failures } = runShipCheck();
  if (failures.length === 0) {
    console.log("ship check: pass");
  } else {
    console.log("ship check: FAIL");
    for (const failure of failures) console.log(" - " + failure);
    process.exit(1);
  }
}
