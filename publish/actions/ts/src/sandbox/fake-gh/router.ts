// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The fake gh's front door: argv in, exit code + stdout + stderr out (gov sandbox, plan T02).
 * Pure with respect to the process: it takes the state folder, the working directory and a stdin reader as
 * arguments, so tests call it directly and `main.ts` is the only part that touches the real process.
 */
import { parseArgs } from "./args.js";
import { GhExit, unsupported } from "./errors.js";
import { jq, JqUnsupported } from "./jq.js";
import { graphql, projectCmd } from "./project.js";
import { api, issue, labelCreate, pr, search, VERSION_TEXT } from "./rest.js";
import { Store } from "./store.js";
import type { Ctx, Out } from "./types.js";
import { World } from "./world.js";

export interface RunDeps {
  readonly stateDir: string;
  readonly cwd: string;
  readonly stdin: () => string;
  readonly now?: () => string;
}
export interface Result { readonly code: number; readonly stdout: string; readonly stderr: string }

function dispatch(c: Ctx): Out {
  const cmd = c.a.positional[0];
  switch (cmd) {
    case "api": return c.a.positional[1] === "graphql" ? graphql(c) : api(c);
    case "issue": return issue(c);
    case "pr": return pr(c);
    case "search": return search(c);
    case "label":
      if (c.a.positional[1] === "create") return labelCreate(c);
      throw unsupported(`label ${c.a.positional[1] ?? ""}`.trim());
    case "project": return projectCmd(c);
    default: throw unsupported(`the command '${cmd ?? ""}'`);
  }
}

/** Print an Out the way gh would: --jq filters a JSON value (strings raw, one result per line). */
function render(out: Out, jqExpr: string | null): string {
  if (out.text !== undefined) return out.text;
  if (out.json === undefined) return "";
  if (jqExpr !== null) {
    const lines = jq(jqExpr, out.json);
    return lines.length ? `${lines.join("\n")}\n` : "";
  }
  return `${JSON.stringify(out.json)}${out.newline ? "\n" : ""}`;
}

export function runGh(argv: readonly string[], deps: RunDeps): Result {
  try {
    if (argv[0] === "--version" || argv[0] === "version") return { code: 0, stdout: VERSION_TEXT, stderr: "" };
    const a = parseArgs(argv);
    const world = new World({ store: new Store(deps.stateDir), ...(deps.now ? { now: deps.now } : {}) });
    const out = dispatch({ w: world, a, cwd: deps.cwd, stdin: deps.stdin });
    return { code: 0, stdout: render(out, a.jq), stderr: out.stderr ?? "" };
  } catch (e) {
    if (e instanceof GhExit) return { code: e.code, stdout: e.stdout, stderr: e.stderr };
    if (e instanceof JqUnsupported) return { code: 1, stdout: "", stderr: `${e.message}\n` };
    return { code: 1, stdout: "", stderr: `gh (sandbox): internal error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
