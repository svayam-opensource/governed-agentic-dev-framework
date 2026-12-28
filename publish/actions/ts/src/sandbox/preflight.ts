// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** What the sandbox needs from the machine before it creates anything: real git, new enough for GIT_CONFIG_GLOBAL. */

export const MIN_GIT: readonly [number, number] = [2, 32];

export function parseGitVersion(text: string): [number, number, number] | null {
  const m = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

export function installHint(platform: NodeJS.Platform): string {
  if (platform === "win32") return "Install Git for Windows (https://git-scm.com/download/win, or `winget install Git.Git`), then open a new terminal.";
  if (platform === "darwin") return "Install the Xcode command line tools (`xcode-select --install`), or `brew install git`.";
  return "Install git with your distribution's package manager (for example `apt install git` or `dnf install git`).";
}

/** Null when git is usable; otherwise the lines to show. gov never installs anything for the user here. */
export function checkGit(gitVersionOutput: string | null, platform: NodeJS.Platform): string[] | null {
  if (gitVersionOutput === null) return ["git is not installed (or not on PATH). The sandbox uses real git, locally.", installHint(platform)];
  const v = parseGitVersion(gitVersionOutput);
  if (!v) return [`could not read the git version from "${gitVersionOutput.trim().slice(0, 60)}".`, installHint(platform)];
  if (v[0] < MIN_GIT[0] || (v[0] === MIN_GIT[0] && v[1] < MIN_GIT[1])) {
    return [`git ${v.join(".")} is too old: the sandbox needs git ${MIN_GIT.join(".")} or newer to keep its settings apart from yours.`, installHint(platform)];
  }
  return null;
}
