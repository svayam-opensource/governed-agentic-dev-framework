// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE REAL TERMINAL BEHIND /dev/tty (PRJ-121 F231, Policy Owner ruling 2026-12-10).
 *
 * The installer runs inside `curl … | bash`: its stdin is the download, so the only way it can give gov a terminal
 * is `gov < /dev/tty`. On macOS that descriptor is the /dev/tty ALIAS, and kqueue refuses to watch it. Claude Code
 * is a Bun program that watches stdin with kqueue, so choosing it at the end of an install died at once:
 *
 *     error: EINVAL: invalid argument, kqueue      (Bun v1.4.4, macOS arm64 — the Policy Owner's install, 2026-12-09)
 *
 * Measured on macOS 2026-12-10 inside a pty: kqueue on a stdin opened from /dev/tty → EINVAL; on the device behind it
 * (`/dev/ttys006`, named by `ps -o tty=`) → OK. A stdin from /dev/tty is recognisable: its device number is
 * /dev/tty's own (33554432), where a shell's stdin carries the pty's (268435462). So gov opens the real device and
 * hands THAT to the agent. Everywhere else — Linux, Windows, a stdin that is already the device — nothing changes.
 *
 * The first `gov work` is the policy-in-action experience the install exists for, which is why the agent is still
 * launched from the installer rather than leaving the person to type `gov work` (the ruling).
 */
import * as fs from "node:fs";
import { tryRun } from "../run-process.js";

export interface RealTtyDeps {
  readonly platform: NodeJS.Platform;
  /** The device number of `fd`, or null when it is not a character device. */
  readonly rdevOf: (fd: number) => number | null;
  /** /dev/tty's device number, or null. */
  readonly ttyAliasRdev: () => number | null;
  /** The controlling terminal's name, as `ps -o tty=` prints it ("ttys006"), or null. */
  readonly ttyName: () => string | null;
  readonly open: (path: string) => number;
}

const defaults: RealTtyDeps = {
  platform: process.platform,
  rdevOf: (fd) => { try { const st = fs.fstatSync(fd); return st.isCharacterDevice() ? st.rdev : null; } catch { /* a closed or odd descriptor is "not the alias": stdin is inherited as before */ return null; } },
  ttyAliasRdev: () => { try { return fs.statSync("/dev/tty").rdev; } catch { /* no controlling terminal: nothing to translate */ return null; } },
  ttyName: () => tryRun("ps", ["-o", "tty=", "-p", String(process.pid)])?.trim() || null,
  open: (p) => fs.openSync(p, "r+"),
};

/**
 * When `fd` is the /dev/tty alias on macOS, the real terminal device opened for reading and writing — the caller
 * passes it as the agent's stdin and closes it after. Otherwise null, and the agent inherits stdin as before.
 * Never throws: anything unexpected is "no change", which is today's behaviour.
 */
export function realTerminalFor(fd: number, deps: RealTtyDeps = defaults): { readonly fd: number; readonly path: string } | null {
  if (deps.platform !== "darwin") return null;
  const mine = deps.rdevOf(fd);
  const alias = deps.ttyAliasRdev();
  if (mine === null || alias === null || mine !== alias) return null;
  const name = deps.ttyName();
  // "ttys006" — never "??" (no controlling terminal) or anything that could name another file.
  if (!name || !/^tty[a-z0-9]+$/i.test(name)) return null;
  const path = `/dev/${name}`;
  try { return { fd: deps.open(path), path }; } catch { /* unopenable: launch as before rather than refuse — never worse than today */ return null; }
}
