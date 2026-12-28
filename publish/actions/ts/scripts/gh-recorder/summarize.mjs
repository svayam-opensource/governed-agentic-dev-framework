// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Turn a recording into the list of gh call SHAPES the sandbox's fake gh must answer.
 *   node scripts/gh-recorder/summarize.mjs <recording.jsonl>
 *   node scripts/gh-recorder/summarize.mjs <recording.jsonl> --fixtures <out-dir> --map princy1511=sandbox-you --map me@x.com=you@example.com
 * Without --fixtures it only prints the table (safe anywhere). With it, each shape's first reply is written to
 * <out-dir> after sanitize(): review the files before committing them; a name not in --map stays as it was.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseJsonl, summarize, shapeOf, sanitize, parseMap, scrubIds } from "./lib.mjs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--fixtures" && args[args.indexOf(a) - 1] !== "--map" && args[args.indexOf(a) - 1] !== "--exclude");
if (!file) {
  process.stderr.write("usage: node scripts/gh-recorder/summarize.mjs <recording.jsonl> [--fixtures <dir>] [--map real=replacement]...\n");
  process.exit(2);
}
const fixturesDir = args.includes("--fixtures") ? args[args.indexOf("--fixtures") + 1] : null;
const mapItems = [];
args.forEach((a, i) => { if (a === "--map") mapItems.push(args[i + 1]); });
const map = parseMap(mapItems);
const excludes = [];
args.forEach((a, i) => { if (a === "--exclude") excludes.push(args[i + 1]); });
const ids = new Map();
const clean = (t) => scrubIds(sanitize(t, map), ids);

const { entries, bad } = parseJsonl(fs.readFileSync(file, "utf8"));
if (bad.length) process.stderr.write(`warning: lines not JSON (skipped): ${bad.join(", ")}\n`);
const rows = summarize(entries);
process.stdout.write(`${entries.length} calls, ${rows.length} distinct shapes\n\n`);
process.stdout.write(`${"count".padStart(5)} ${"fail".padStart(4)}  shape\n`);
for (const r of rows) process.stdout.write(`${String(r.count).padStart(5)} ${String(r.failures).padStart(4)}  ${r.key}\n`);

if (fixturesDir) {
  fs.mkdirSync(fixturesDir, { recursive: true });
  const seen = new Set();
  let n = 0;
  for (const e of entries) {
    const key = shapeOf(e.argv ?? []).key;
    if (seen.has(key)) continue;
    if (excludes.some((x) => key.includes(x))) continue;
    seen.add(key);
    n++;
    const name = `${String(n).padStart(3, "0")}-${clean(key).replace(/[^A-Za-z0-9]+/g, "_").slice(0, 60)}.json`;
    const out = {
      shape: clean(key),
      argv: (e.argv ?? []).map((a) => clean(a)),
      stdin: e.stdin === null || e.stdin === undefined ? null : clean(e.stdin),
      exit: e.exit,
      stdout: clean(e.stdout ?? ""),
      stderr: clean(e.stderr ?? ""),
    };
    fs.writeFileSync(path.join(fixturesDir, name), `${JSON.stringify(out, null, 2)}\n`);
  }
  process.stdout.write(`\n${n} fixtures written to ${fixturesDir}. REVIEW them before committing: only names in --map were replaced.\n`);
}
