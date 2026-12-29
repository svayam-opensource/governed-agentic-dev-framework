// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The files that put the fake gh on PATH: a POSIX `gh` script, and on Windows a tiny `gh.exe` (a `.cmd` cannot
 * carry a multi-line argument, and gov passes multi-line GraphQL queries). Same design as the T01 recorder's
 * launchers (scripts/gh-recorder/lib.mjs); a test keeps the two from drifting apart.
 *
 * Compiling the .exe needs a process; that is injected (`compile`), so this module stays free of child_process.
 */
import * as fs from "node:fs";
import * as path from "node:path";

export const MARKER = ".gh-recorder";

export interface LauncherInput { nodePath: string; entryPath: string }

export function launcherFiles({ nodePath, entryPath }: LauncherInput): { posix: string; windows: string } {
  return {
    posix: `#!/bin/sh\nexec "${nodePath}" "${entryPath}" "$@"\n`,
    windows: `@echo off\r\n"${nodePath}" "${entryPath}" %*\r\nexit /b %ERRORLEVEL%\r\n`,
  };
}

/** C# source of gh.exe: starts node with the arguments quoted by the Windows rules (CommandLineToArgvW). */
export function winShimSource({ nodePath, entryPath }: LauncherInput): string {
  const cs = (v: string): string => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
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

export interface WriteOptions extends LauncherInput {
  dir: string;
  /** The command the launcher is: "gh" (default) or "gov". */
  name?: string;
  platform: NodeJS.Platform;
  /** Windows only: build `out` from the C# file `src`. Return an error text, or null when it worked. */
  compile?: (src: string, out: string) => string | null;
}

/** Writes the launcher folder. Returns warnings (empty when everything worked). */
export function writeLaunchers(o: WriteOptions): string[] {
  const warnings: string[] = [];
  const name = o.name ?? "gh";
  const f = launcherFiles(o);
  fs.mkdirSync(o.dir, { recursive: true });
  // The marker keeps the recorder's findRealGh from picking this folder as "the real gh".
  fs.writeFileSync(path.join(o.dir, MARKER), "sandbox gh launcher folder: never the real gh\n");
  fs.writeFileSync(path.join(o.dir, name), f.posix, { mode: 0o755 });
  if (o.platform === "win32") {
    fs.writeFileSync(path.join(o.dir, `${name}.cmd`), f.windows);
    const src = path.join(o.dir, `${name}-shim.cs`);
    fs.writeFileSync(src, winShimSource(o));
    const err = o.compile ? o.compile(src, path.join(o.dir, `${name}.exe`)) : "no compiler given";
    fs.rmSync(src, { force: true });
    if (err !== null) warnings.push(`could not build ${name}.exe (${err}); ${name}.cmd loses multi-line arguments, so the sandbox cannot start`);
  }
  return warnings;
}
