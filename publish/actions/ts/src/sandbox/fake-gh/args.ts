// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gh` command-line parsing for the fake (gov sandbox, plan T02).
 *
 * Only the flags gov actually passes are known (the first recorded tour plus the source scan). A flag outside the
 * list fails loudly instead of being guessed at: a wrong guess here would make the sandbox answer a question gov
 * did not ask.
 */
import { unsupported } from "./errors.js";

/**
 * Flags that take a value, with their long name (`-R` and `--repo` are one flag). A few short flags mean different
 * things in `gh api` and in the other commands (`-F` is a typed field in `gh api` and a body file in
 * `gh issue create`; `-H` is a header and a head branch), so those are tabled per mode.
 */
const COMMON_VALUE_FLAGS: Readonly<Record<string, string>> = {
  "--jq": "jq", "-q": "jq",
  "--json": "json",
  "--repo": "repo", "-R": "repo",
  "--method": "method", "-X": "method",
  "--input": "input",
  "--title": "title", "-t": "title",
  "--body": "body", "-b": "body",
  "--body-file": "bodyfile",
  "--label": "label", "-l": "label",
  "--assignee": "assignee", "-a": "assignee",
  "--add-assignee": "addassignee", "--remove-assignee": "removeassignee",
  "--add-label": "addlabel", "--remove-label": "removelabel",
  "--base": "base", "-B": "base",
  "--head": "head",
  "--state": "state", "-s": "state",
  "--limit": "limit", "-L": "limit",
  "--owner": "owner",
  "--format": "format",
  "--url": "url",
  "--comment": "comment", "-c": "comment",
  "--template": "template",
  "--color": "color",
  "--description": "description",
  "--name": "name",
  "--hostname": "hostname",
  "--reason": "reason",
};
const API_VALUE_FLAGS: Readonly<Record<string, string>> = {
  "--field": "field", "-F": "field",
  "--raw-field": "rawfield", "-f": "rawfield",
  "--header": "header", "-H": "header",
};
const OTHER_VALUE_FLAGS: Readonly<Record<string, string>> = {
  "-F": "bodyfile",
  "-H": "head",
};

/** Flags that stand alone. */
const COMMON_BOOL_FLAGS: Readonly<Record<string, string>> = {
  "--paginate": "paginate",
  "--include": "include", "-i": "include",
  "--private": "private", "--public": "public", "--internal": "internal",
  "--silent": "silent",
  "--slurp": "slurp",
  "--web": "web", "-w": "web",
  "--force": "force",
  "--yes": "yes",
  "--draft": "draft",
};

export interface Field {
  readonly name: string;
  readonly value: string;
  /** `-F` (typed: numbers, booleans, @file) as against `-f` (always a string). */
  readonly typed: boolean;
}

export interface Parsed {
  /** The words that are not flags: `["issue", "view", "7"]`, `["api", "user"]`. */
  readonly positional: readonly string[];
  /** Every value-taking flag, by long name, in the order given (a flag may repeat). */
  readonly values: Readonly<Record<string, readonly string[]>>;
  /** `-f name=value` and `-F name=value`, in order. */
  readonly fields: readonly Field[];
  readonly bools: ReadonlySet<string>;
  /** The jq expression of `--jq` / `-q`, or null. */
  readonly jq: string | null;
  /** The field list of `--json a,b,c`, or null. */
  readonly json: readonly string[] | null;
  readonly repo: string | null;
  readonly method: string | null;
}

/** Parse `gh`'s argv (without the program name). Throws GhExit for a flag the fake does not know. */
export function parseArgs(argv: readonly string[]): Parsed {
  const positional: string[] = [];
  const values: Record<string, string[]> = {};
  const fields: Field[] = [];
  const bools = new Set<string>();
  const add = (k: string, v: string): void => { (values[k] ??= []).push(v); };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") { positional.push(...argv.slice(i + 1)); break; }   // everything after `--` is text, not flags
    if (a === "-" || !a.startsWith("-")) { positional.push(a); continue; }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    const inline = eq > 0 ? a.slice(eq + 1) : null;

    if (COMMON_BOOL_FLAGS[name] !== undefined) { bools.add(COMMON_BOOL_FLAGS[name]!); continue; }
    if (name === "-d" && argv[0] === "pr") { bools.add("draft"); continue; }
    if (name === "-d" && argv[0] === "label") { const v = argv[++i]; if (v === undefined) throw unsupported("the flag -d with no value"); add("description", v); continue; }
    const key = COMMON_VALUE_FLAGS[name] ?? (argv[0] === "api" ? API_VALUE_FLAGS[name] : OTHER_VALUE_FLAGS[name]);
    if (key === undefined) throw unsupported(`the flag ${name}`);
    const val = inline ?? argv[++i];
    if (val === undefined) throw unsupported(`the flag ${name} with no value`);
    if (key === "field" || key === "rawfield") {
      const at = val.indexOf("=");
      if (at <= 0) throw unsupported(`the field '${val}' (expected name=value)`);
      fields.push({ name: val.slice(0, at), value: val.slice(at + 1), typed: key === "field" });
    } else add(key, val);
  }

  const one = (k: string): string | null => values[k]?.[values[k]!.length - 1] ?? null;
  const json = one("json");
  return {
    positional, values, fields, bools,
    jq: one("jq"),
    json: json === null ? null : json.split(",").map((s) => s.trim()).filter(Boolean),
    repo: one("repo"),
    method: one("method"),
  };
}

/** `-F`'s typing the way gh does it: integers and true/false/null become values, everything else stays text. */
export function typedValue(f: Field): string | number | boolean | null {
  if (!f.typed) return f.value;
  if (/^-?\d+$/.test(f.value)) return Number(f.value);
  if (f.value === "true") return true;
  if (f.value === "false") return false;
  if (f.value === "null") return null;
  return f.value;
}

/** The first value of a flag, or null. */
export function first(p: Parsed, key: string): string | null {
  return p.values[key]?.[0] ?? null;
}
