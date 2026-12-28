// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** Test helpers for the fake gh: a seeded sandbox, the recorded golden fixtures, and a structure comparison. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runGh, type Result } from "../../../src/sandbox/fake-gh/router.js";
import { Store } from "../../../src/sandbox/fake-gh/store.js";
import { World } from "../../../src/sandbox/fake-gh/world.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures", "gh");

export interface Golden { shape: string; argv: string[]; stdin: string | null; exit: number; stdout: string; stderr: string }

export function goldens(): Golden[] {
  return fs.readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), "utf8")) as Golden);
}
/** The first golden whose argv satisfies `pred`; fails the test run loudly if there is none. */
export function golden(pred: (argv: string[]) => boolean, why: string): Golden {
  const g = goldens().find((x) => pred(x.argv));
  if (!g) throw new Error(`no golden fixture for: ${why}`);
  return g;
}
export const isGraphql = (argv: string[], text: string): boolean => argv[1] === "graphql" && argv.some((a) => a.startsWith("query=") && a.includes(text));

export interface Sandbox { dir: string; w: World; run: (argv: string[], cwd?: string) => Result; clean: () => void }

/** A sandbox state folder with a fixed clock, seeded like the recorded tour: org acme, repo gov_repo, project 3. */
export function makeSandbox(seed: (w: World) => void = defaultSeed): Sandbox {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakegh-"));
  let tick = 0;
  const now = (): string => `2026-01-01T00:00:${String(tick++ % 60).padStart(2, "0")}Z`;
  const w = new World({ store: new Store(dir), now });
  seed(w);
  return {
    dir, w,
    run: (argv, cwd = dir) => runGh(argv, { stateDir: dir, cwd, stdin: () => "", now }),
    clean: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function defaultSeed(w: World): void {
  w.store.write("users.json", { login: "sandbox-you", id: 1001, name: null, email: null });
  w.store.write("owners/acme.json", { next: 3 });
  w.putRepo({
    owner: "acme", name: "gov_repo", private: true, empty: false, defaultBranch: "main", govRepo: true,
    rootEntries: ["README.md", "org-config.yaml", "policies"], next: 1, issues: [], prs: [],
    labels: [{ name: "anchor", color: "FEF2C0", description: "" }],
  });
  w.createProject("acme", "Make the policy ours");
}

/** Keys and types must match; an empty golden array matches any array; null in the golden matches anything. */
export function sameShape(want: unknown, got: unknown, at = "$"): string[] {
  if (want === null) return [];
  if (Array.isArray(want)) {
    if (!Array.isArray(got)) return [`${at}: want an array, got ${typeof got}`];
    if (want.length === 0) return [];
    if (got.length === 0) return [`${at}: want a non-empty array`];
    return sameShape(want[0], got[0], `${at}[0]`);
  }
  if (typeof want === "object") {
    if (got === null || typeof got !== "object" || Array.isArray(got)) return [`${at}: want an object, got ${got === null ? "null" : typeof got}`];
    const out: string[] = [];
    const w = want as Record<string, unknown>; const g = got as Record<string, unknown>;
    for (const k of Object.keys(w)) { if (!(k in g)) out.push(`${at}.${k}: missing`); else out.push(...sameShape(w[k], g[k], `${at}.${k}`)); }
    for (const k of Object.keys(g)) if (!(k in w)) out.push(`${at}.${k}: not in the real reply`);
    return out;
  }
  return typeof want === typeof got ? [] : [`${at}: want ${typeof want}, got ${got === null ? "null" : typeof got}`];
}

export function argvWithQueryFrom(g: Golden): string[] { return g.argv; }
