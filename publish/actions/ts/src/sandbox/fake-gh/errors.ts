// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE DESIGNED FAILURES of the fake gh (gov sandbox, plan T02).
 *
 * Several real `gh` calls fail ON PURPOSE and gov treats the failure as an answer: `gh pr view` on a branch with no
 * pull request exits 1 ("no pull requests found for branch ..."), a repository with no commits answers 404, adding a
 * label that does not exist fails until gov creates it. The fake must give the same exit code and the same words,
 * or gov takes a different path from the one it takes against GitHub. Every message below was seen in the first
 * recorded tour (T01); the wording is copied, not paraphrased.
 */

/** A call that ends the way gh would end it: an exit code, text for stderr, and (rarely) text for stdout. */
export class GhExit extends Error {
  constructor(readonly code: number, readonly stderr: string, readonly stdout: string = "") {
    super(stderr.trim() || `gh exited ${code}`);
    this.name = "GhExit";
  }
}

/** Anything the fake does not implement fails loudly and names itself, never silently answers. */
export function unsupported(what: string): GhExit {
  return new GhExit(1, `gh (sandbox): ${what} is not supported by the sandbox gh\n`);
}

/** `gh pr view` / `gh pr view <branch>` when the branch has no pull request. */
export function noPullRequest(branch: string): GhExit {
  return new GhExit(1, `no pull requests found for branch "${branch}"\n`);
}

/** `gh api repos/o/r/contents` on a repository with no commits: the body goes to stdout, the line to stderr. */
export function repositoryEmpty(): GhExit {
  const body = { message: "This repository is empty.", documentation_url: "https://docs.github.com/v3/repos/contents/#get-contents", status: "404" };
  return new GhExit(1, "gh: This repository is empty. (HTTP 404)\n", JSON.stringify(body));
}

/** `gh issue create --label x` when label x does not exist in the repository. */
export function labelNotFound(label: string): GhExit {
  return new GhExit(1, `could not add label: '${label}' not found\n`);
}

/** A repository, issue or pull request the state does not know: the way gh words a 404. */
export function notFound(): GhExit {
  return new GhExit(1, "gh: Not Found (HTTP 404)\n", JSON.stringify({ message: "Not Found", status: "404" }));
}
