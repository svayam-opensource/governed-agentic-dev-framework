// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The current git branch of a directory, read from the files (no `git` process): `gh pr view` with no argument
 * means "the pull request for the branch I am on". Handles a normal checkout (`.git` is a folder) and a linked
 * worktree (`.git` is a file that says `gitdir: <path>`), which is how gov lays out a project.
 */
import * as fs from "node:fs";
import * as path from "node:path";

export function currentBranch(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, ".git");
    const st = statOrNull(dotGit);
    if (st) {
      let gitDir = dotGit;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"));
        if (!m) return null;
        gitDir = path.resolve(dir, m[1]!.trim());
      }
      let head: string;
      try { head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8"); } catch { return null; /* unreadable: no branch to report */ }
      const ref = /^ref:\s*refs\/heads\/(.+)$/m.exec(head);
      return ref ? ref[1]!.trim() : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function statOrNull(p: string): fs.Stats | null {
  try { return fs.statSync(p); } catch { return null; /* nothing here: the caller looks in the parent folder */ }
}
