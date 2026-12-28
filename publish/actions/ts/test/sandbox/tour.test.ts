// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The whole offline tour (scripts/sandbox-tour/tour.mjs) as a test, so every OS of the CI matrix runs it: gov's real
 * code, the fake gh and real git, from `gov project --seed` to the archived project. Needs the `tsc` output (lib/esm).
 */
import { expect } from "chai";
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("the offline tour, end to end", function () {
  this.timeout(300000);
  before(function () { if (!fs.existsSync(path.join(ROOT, "lib", "esm", "cli", "bin.js"))) this.skip(); });

  it("runs gov project, work, issue, task, rules propose, merge, close, approval and archive with no network", () => {
    // NODE_OPTIONS (mocha's `--import tsx`) is dropped: the tour runs the BUILT gov from a temp folder.
    const env = { ...process.env, GH_TOKEN: "", GITHUB_TOKEN: "" };
    delete env.NODE_OPTIONS;
    const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "sandbox-tour", "tour.mjs")], { encoding: "utf8", env });
    const text = `${r.stdout}\n${r.stderr}`;
    expect(r.status, text.slice(-3000)).to.equal(0);
    expect(text).to.match(/merged and archived/);
    expect(text).to.match(/UNTOUCHED/);
    expect(text).not.to.match(/is not supported by the sandbox gh/);
  });
});
