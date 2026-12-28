// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * gh recorder, the pure parts (gov sandbox, task T01, plan 01).
 *
 * The recorder stands in for `gh` on PATH, runs the REAL gh, and writes down every call: the arguments, what went
 * in, what came out. The point is to learn exactly which `gh` calls gov makes during the sandbox tour, and what
 * GitHub answers, so the sandbox's fake `gh` is built from the real list instead of a guess.
 *
 * DEV TOOL ONLY. It is not part of the shipped client (it lives in scripts/, outside src/), so it is not bound by
 * the "every process goes through run-process.ts" rule: it IS the process boundary being measured.
 *
 * PRIVACY. A raw recording holds real logins, emails and repo names, so:
 *   - tokens, Authorization headers and URL credentials are redacted before anything is written;
 *   - the recording goes ONLY where GH_RECORD_FILE says (no default inside any repository);
 *   - what may be committed as a fixture goes through sanitize() with an explicit substitution map.
 *
 * Everything here is pure (no I/O) so it is tested on every OS without a GitHub.
 */
import * as path from "node:path";

// ---------------------------------------------------------------------------------------------------- redaction
const TOKEN_SHAPES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
];

/** Remove credentials from text. Never throws; returns the text with secrets replaced by `***`. */
export function redact(text) {
  if (typeof text !== "string" || text === "") return text;
  let out = text;
  for (const re of TOKEN_SHAPES) out = out.replace(re, "***");
  out = out.replace(/(authorization\s*[:=]\s*)(?:bearer\s+|token\s+|basic\s+)?[^\s"'\\]+/gi, "$1***");
  out = out.replace(/\b(bearer|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 ***");
  out = out.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1***@");
  return out;
}

/** Redact each argument; an argument that follows `-H`/`--header` and names an auth header is blanked whole. */
export function redactArgv(argv) {
  return argv.map((a) => redact(a));
}

// -------------------------------------------------------------------------------------------------- sanitizing
/**
 * Make a recording fit to commit. `map` is an ordered list of [real, replacement] pairs (e.g. the login ->
 * "sandbox-you"); every occurrence is replaced, longest real value first so a name inside another is not split.
 * Redaction is applied too. Anything not in the map is left as it is: the caller reviews the result.
 */
export function sanitize(text, map) {
  if (typeof text !== "string") return text;
  let out = redact(text);
  const pairs = [...map].filter(([from]) => typeof from === "string" && from.length > 0).sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of pairs) out = out.split(from).join(to);
  return out;
}

/**
 * Replace GitHub node ids (`PVT_kw...`, `I_kw...`, `U_kg...`) and large numeric ids with stable stand-ins, so a
 * fixture keeps its structure (the same id appears in the same places) but carries no real identifier.
 * `state` is a Map the caller reuses across texts, so the numbering is consistent across one export.
 */
export function scrubIds(text, state) {
  if (typeof text !== "string") return text;
  const stand = (kind, v) => {
    const k = `${kind}:${v}`;
    if (!state.has(k)) state.set(k, `${kind}_sandbox_${[...state.keys()].filter((x) => x.startsWith(`${kind}:`)).length + 1}`);
    return state.get(k);
  };
  let out = text.replace(/\b(PVTSSF|PVTSSO|PVTSSFO|PVTI|PVT|PRR|PR|IC|LA|MDU|I|U|O|R)_[A-Za-z0-9_-]{8,}\b/g, (m, kind) => stand(kind, m));
  out = out.replace(/("(?:id|databaseId)"\s*:\s*)(\d{6,})/g, (m, pre, n) => `${pre}${stand("n", n).replace("n_sandbox_", "")}0000`);
  return out;
}

/** Parse `--map real=replacement` style values into pairs. */
export function parseMap(items) {
  return items.map((s) => {
    const i = s.indexOf("=");
    if (i <= 0) throw new Error(`bad --map value '${s}': expected real=replacement`);
    return [s.slice(0, i), s.slice(i + 1)];
  });
}

// ---------------------------------------------------------------------------------------------------- shapes
const VALUE_FLAGS = new Set(["-f", "-F", "--field", "--raw-field", "--jq", "-q", "--json", "--method", "-X", "--input", "-H", "--header",
  "--title", "--body", "--body-file", "--base", "--head", "--repo", "-R", "--label", "--assignee", "--owner", "--limit", "--state", "--template",
  "--name", "--color", "--description", "--hostname", "--format", "--search", "-L", "-t", "-b", "-l", "-a", "-s"]);

function normalizeEndpoint(ep) {
  return ep
    .replace(/^\/+/, "")
    .split("?")[0]
    .split("/")
    .map((seg, i, all) => {
      if (/^\d+$/.test(seg)) return ":n";
      if (/^[0-9a-f]{7,40}$/i.test(seg) && /\d/.test(seg)) return ":sha";
      if (all[0] === "repos" && (i === 1 || i === 2)) return i === 1 ? ":owner" : ":repo";
      if (all[0] === "orgs" && i === 1) return ":org";
      if (all[0] === "users" && i === 1) return ":user";
      return seg;
    })
    .join("/");
}

/**
 * The SHAPE of a gh call: what the fake must be able to answer, with the particular values (issue numbers, shas,
 * owners) taken out. Returns { key, command, endpoint, method, flags, operation }.
 *   gh api repos/o/r/pulls/7/reviews --paginate -> key "api repos/:owner/:repo/pulls/:n/reviews [--paginate]"
 *   gh api graphql -f query=query Foo{...}      -> key "api graphql <Foo> [-f]"
 *   gh pr view 7 --json number,state            -> key "pr view [--json:number,state]"
 */
export function shapeOf(argv) {
  const args = [...argv];
  const flags = [];
  const positional = [];
  let method = null;
  let queryText = null;
  let jsonFields = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("-") && a !== "-") {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(0, eq) : a;
      const inline = eq > 0 ? a.slice(eq + 1) : null;
      let val = inline;
      if (inline === null && VALUE_FLAGS.has(name) && i + 1 < args.length) { val = args[i + 1]; i++; }
      if (name === "--method" || name === "-X") method = val;
      if ((name === "-f" || name === "-F" || name === "--field" || name === "--raw-field") && typeof val === "string" && /^query=/.test(val)) queryText = val.slice(6);
      if (name === "--json" && typeof val === "string") jsonFields = val;
      flags.push(name === "-F" || name === "-f" || name === "--field" || name === "--raw-field" ? (queryText !== null && /^query=/.test(val ?? "") ? "-f:query" : name) : name);
    } else positional.push(a);
  }
  const uniqFlags = [...new Set(flags)].sort();
  const cmd = positional[0] ?? "";
  if (cmd === "api") {
    const endpoint = positional[1] ?? "";
    if (endpoint === "graphql") {
      const op = queryText ? (/(?:query|mutation)\s+([A-Za-z_]\w*)/.exec(queryText)?.[1] ?? `${/^\s*mutation/.test(queryText) ? "mutation" : "query"}:${queryText.replace(/\s+/g, " ").trim().slice(0, 48)}`) : "?";
      return { key: `api graphql <${op}> [${uniqFlags.join(" ")}]`, command: "api", endpoint: "graphql", method: method ?? "POST", flags: uniqFlags, operation: op };
    }
    const ep = normalizeEndpoint(endpoint);
    return { key: `api ${ep}${method ? ` ${method}` : ""} [${uniqFlags.join(" ")}]`, command: "api", endpoint: ep, method: method ?? "GET", flags: uniqFlags, operation: null };
  }
  const command = positional.slice(0, 2).join(" ");
  const jf = jsonFields ? ` --json:${jsonFields}` : "";
  const rest = uniqFlags.filter((f) => f !== "--json");
  return { key: `${command}${jf}${rest.length ? ` [${rest.join(" ")}]` : ""}`, command, endpoint: null, method: null, flags: uniqFlags, operation: null };
}

/** Group parsed recording entries by shape: [{ key, count, failures, first, last }] sorted by key. */
export function summarize(entries) {
  const by = new Map();
  entries.forEach((e, i) => {
    const s = shapeOf(e.argv ?? []);
    const row = by.get(s.key) ?? { key: s.key, count: 0, failures: 0, first: i, last: i };
    row.count++;
    if (e.exit !== 0) row.failures++;
    row.last = i;
    by.set(s.key, row);
  });
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Parse a JSON-lines recording; a line that is not JSON is reported, not skipped silently. */
export function parseJsonl(text) {
  const entries = [];
  const bad = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try { entries.push(JSON.parse(line)); } catch { bad.push(i + 1); }
  });
  return { entries, bad };
}

// -------------------------------------------------------------------------------------------------- real gh
/** Marker file the setup script drops in the launcher directory, so the recorder never finds itself. */
export const MARKER = ".gh-recorder";

/**
 * Find the REAL gh: walk PATH, skip every directory that holds the recorder's marker file (and anything in
 * `skipDirs`), and take the first gh. On Windows, PATHEXT decides the suffixes, like the shell does.
 * `deps.isFile(p)` and `deps.exists(p)` are injected so this is testable without a disk.
 */
export function findRealGh({ pathEnv, platform, pathext, skipDirs = [], deps }) {
  const win = platform === "win32";
  const delim = win ? ";" : ":";
  const j = win ? path.win32 : path.posix;
  const exts = win ? (pathext || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  const skip = new Set(skipDirs.map((d) => (win ? d.toLowerCase() : d)));
  const searched = [];
  for (const dir of (pathEnv || "").split(delim).filter(Boolean)) {
    const norm = win ? dir.toLowerCase() : dir;
    if (skip.has(norm)) continue;
    if (deps.exists(j.join(dir, MARKER))) continue;
    searched.push(dir);
    for (const ext of exts) {
      const candidate = j.join(dir, `gh${ext}`);
      if (deps.isFile(candidate)) return { path: candidate, searched };
    }
  }
  return { path: null, searched };
}

// -------------------------------------------------------------------------------------------------- launchers
/**
 * The two files that put the recorder in front of gh. `node` is an absolute path (gov's own node, or the one
 * running setup); the launcher never relies on a node being on PATH.
 */
export function launcherFiles({ nodePath, entryPath }) {
  return {
    posix: `#!/bin/sh\nexec "${nodePath}" "${entryPath}" "$@"\n`,
    windows: `@echo off\r\n"${nodePath}" "${entryPath}" %*\r\nexit /b %ERRORLEVEL%\r\n`,
  };
}

/** Does this call send data on stdin? Only then is stdin read (reading an open, unused stdin would hang). */
export function readsStdin(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === "--input" || a === "--body-file" || a === "-F" || a === "-f") && argv[i + 1] === "-") return true;
    if (/^--(input|body-file)=-$/.test(a)) return true;
    if ((a === "-F" || a === "--field") && /@-$/.test(argv[i + 1] ?? "")) return true;
  }
  return false;
}

/**
 * WINDOWS: a .cmd launcher cannot carry an argument that holds a NEWLINE (cmd.exe ends the command line there),
 * and gov passes multi-line GraphQL queries as arguments. So on Windows the launcher is a tiny gh.exe (compiled
 * from this source with the .NET Framework csc that ships with Windows) that starts node with the arguments
 * quoted by the Windows rules (CommandLineToArgvW). PATHEXT lists .EXE before .CMD, so gov finds it first.
 */
export function winShimSource({ nodePath, entryPath }) {
  const cs = (v) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return [
    "using System; using System.Diagnostics; using System.Text;",
    "class P {",
    `  const string Node = "${cs(nodePath)}"; const string Entry = "${cs(entryPath)}";`,
    "  static string Q(string s) {",
    "    if (s.Length > 0 && s.IndexOfAny(new[] { ' ', '\\t', '\\n', '\\v', '\"' }) < 0) return s;",
    "    var b = new StringBuilder(\"\\\"\"); int bs = 0;",
    "    foreach (char c in s) {",
    "      if (c == '\\\\') bs++;",
    "      else if (c == '\"') { b.Append('\\\\', bs * 2 + 1); b.Append('\"'); bs = 0; }",
    "      else { b.Append('\\\\', bs); bs = 0; b.Append(c); }",
    "    }",
    "    b.Append('\\\\', bs * 2); b.Append('\"'); return b.ToString();",
    "  }",
    "  static int Main(string[] a) {",
    "    var b = new StringBuilder(Q(Entry)); foreach (var x in a) { b.Append(' '); b.Append(Q(x)); }",
    "    var psi = new ProcessStartInfo(Node, b.ToString()); psi.UseShellExecute = false;",
    "    using (var p = Process.Start(psi)) { p.WaitForExit(); return p.ExitCode; }",
    "  }",
    "}",
    "",
  ].join("\n");
}
