// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
//
// PUT TEXT ON THE CLIPBOARD (PRJ-121 F236) — the session-start protocol, for an agent release that cannot take it as
// a first message. Never a secret: callers pass the protocol only. Each platform's own tool; none found → false, and
// the caller prints the text instead.
import { runCapture } from "../run-process.js";

/** The commands to try, in order, for this platform. */
export function clipboardCommands(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): ReadonlyArray<readonly [string, readonly string[]]> {
  if (platform === "darwin") return [["pbcopy", []]];
  if (platform === "win32") return [["clip", []]];
  const wayland: ReadonlyArray<readonly [string, readonly string[]]> = env.WAYLAND_DISPLAY ? [["wl-copy", []]] : [];
  return [...wayland, ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
}

export function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  run: (cmd: string, args: readonly string[], input: string) => boolean = (cmd, args, input) => {
    const r = runCapture(cmd, args, { input, timeoutMs: 5000, pgm: "gov-work:cli:clipboard", fn: "copyToClipboard" });
    return r.status === 0;
  },
): boolean {
  for (const [cmd, args] of clipboardCommands(platform, env)) if (run(cmd, args, text)) return true;
  return false;
}
