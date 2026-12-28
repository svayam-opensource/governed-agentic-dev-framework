// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * GitHub's item references (gadf#479): what `WorkTrackerPort.parseItemRef` and `codeReposOf` mean on GitHub. Pure —
 * reading the text, never the network — so nothing above the port knows what a GitHub issue reference looks like.
 */
import type { RepoRef } from "../../ports/vcs.js";
import type { ItemRef, ParsedItemRef } from "../../ports/work-tracker.js";

const NAME = "[A-Za-z0-9_.-]+";
const ISSUE_URL = new RegExp(`^https?://github\\.com/(${NAME})/(${NAME})/issues/(\\d+)/?(?:[?#].*)?$`, "i");
const SHORT_REF = new RegExp(`^(?:(${NAME})/)?(${NAME})#(\\d+)$`);
const CANON = new RegExp(`^https://github\\.com/(${NAME})/(${NAME})/(?:issues|pull)/\\d+$`, "i");

/** An issue URL, `owner/repo#n` or `repo#n` (in `defaultOwner`) — else null. A bare `#n` names no repository. */
export function parseGithubItemRef(text: string, defaultOwner: string): ParsedItemRef | null {
  const t = text.trim();
  const u = ISSUE_URL.exec(t);
  const s = u ? null : SHORT_REF.exec(t);
  const owner = u ? u[1]! : (s?.[1] ?? defaultOwner);
  const repo = u ? u[2] : s?.[2];
  const n = Number(u ? u[3] : s?.[3]);
  if (!repo || !owner || !Number.isSafeInteger(n) || n < 1) return null;
  return { ref: { url: `https://github.com/${owner}/${repo}/issues/${n}` }, short: `${repo}#${n}` };
}

/** The repository an issue or pull request URL is in — on GitHub, where its code work happens. */
export function githubRepoOf(i: ItemRef): RepoRef | null {
  const m = CANON.exec(i.url.trim());
  return m ? { owner: m[1]!, name: m[2]! } : null;
}
