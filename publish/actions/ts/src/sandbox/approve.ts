// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * `gov sandbox approve` and `gov sandbox status`: the approval half of the tour.
 *
 * In real life the Check Owner approves the governance pull request and a person merges it; gov does neither. Here the
 * sandbox plays both people, so the learner can see the gate open and `gov close` archive the project: `acme-checker`
 * writes one APPROVED review on the head commit, and the pull request is merged into its base in the local bare repo.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Store } from "./fake-gh/store.js";
import { World, type PullState } from "./fake-gh/world.js";
import { sandboxEnv } from "./env.js";
import { fwd, GOV_REPO, LOGIN, ORG, type Layout } from "./layout.js";
import type { Exec } from "./create.js";

export const CHECK_OWNER = "acme-checker";

export interface ApproveDeps {
  readonly layout: Layout;
  readonly platform: NodeJS.Platform;
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly exec: Exec;
  readonly now: () => string;
}
export type Done = { ok: true; lines: string[] } | { ok: false; why: string };

const worldOf = (d: ApproveDeps): World => new World({ store: new Store(d.layout.state), now: d.now });
const git = (d: ApproveDeps, args: string[], cwd: string): string | null => {
  const r = d.exec("git", args, { cwd, env: sandboxEnv(d.layout, d.baseEnv, d.platform) });
  return r.status === 0 ? r.stdout : `git ${args.join(" ")}: ${(r.stderr || r.stdout).trim().split("\n").slice(-2).join(" ")}`;
};
const isApproved = (p: PullState): boolean => p.reviews.some((r) => r.state === "APPROVED" && r.user === CHECK_OWNER);

/** Which pull request: the one named, else the only open one. A reason when it is neither. */
function pick(w: World, wanted: number | null): { pr: PullState } | { why: string } {
  const repo = w.repo(ORG, GOV_REPO);
  if (!repo) return { why: "the sandbox has no governance repository state; run `gov sandbox reset`." };
  if (wanted !== null) {
    const p = repo.prs.find((x) => x.number === wanted);
    if (!p) return { why: `there is no pull request #${wanted} in the sandbox.` };
    if (p.state === "MERGED") return { why: `pull request #${wanted} is already approved and merged. Run \`gov close\` again to archive the project.` };
    if (p.state !== "OPEN") return { why: `pull request #${wanted} is closed, not open.` };
    return { pr: p };
  }
  const open = repo.prs.filter((p) => p.state === "OPEN");
  if (open.length === 0) {
    return { why: repo.prs.some((p) => p.state === "MERGED")
      ? "there is no open pull request: the last one is already merged. Run `gov close` again to archive the project."
      : "there is no pull request to approve yet. `gov close` opens it (after `gov task`, your edit and `gov merge`)." };
  }
  if (open.length > 1) return { why: `${open.length} pull requests are open (${open.map((p) => `#${p.number}`).join(", ")}). Say which: gov sandbox approve <number>.` };
  return { pr: open[0]! };
}

export function approve(d: ApproveDeps, wanted: number | null): Done {
  const l = d.layout;
  if (!fs.existsSync(l.marker)) return { ok: false, why: "there is no sandbox here. `gov sandbox start` makes one." };
  const w = worldOf(d);
  const got = pick(w, wanted);
  if ("why" in got) return { ok: false, why: got.why };
  const pr = got.pr;
  if (isApproved(pr)) return { ok: false, why: `pull request #${pr.number} is already approved by ${CHECK_OWNER}. A person merges it: nothing more to do here.` };

  const sha = git(d, ["rev-parse", `refs/heads/${pr.head}`], l.bareGovRepo);
  if (sha === null || /^git /.test(sha)) return { ok: false, why: `cannot find the branch ${pr.head} of pull request #${pr.number} in the sandbox's repository. ${sha ?? ""}`.trim() };

  // the person merges it (simulated): a merge commit on the base branch of the local bare repo
  const tmp = path.join(l.root, `merge-${process.pid}`);
  try {
    const steps: Array<[string[], string]> = [
      [["clone", "-q", fwd(l.bareGovRepo), tmp], l.root],
      [["checkout", "-q", "-B", pr.base, `origin/${pr.base}`], tmp],
      [["merge", "-q", "--no-ff", "-m", `Merge pull request #${pr.number} from ${pr.head}`, `origin/${pr.head}`], tmp],
      [["push", "-q", "origin", pr.base], tmp],
    ];
    for (const [args, cwd] of steps) {
      const bad = git(d, args, cwd);
      if (bad !== null && /^git /.test(bad)) return { ok: false, why: bad };
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  // what the person's own machine does after a merge on GitHub: pull. The governance clone's `main` is what `gov close` judges by.
  const pulled = git(d, ["pull", "-q", "--ff-only", "origin", pr.base], l.govRepo);
  if (pulled !== null && /^git /.test(pulled)) return { ok: false, why: `the pull request was merged, but your governance clone could not be brought up to date: ${pulled}` };

  const at = d.now();
  w.updateRepo(ORG, GOV_REPO, (r) => {
    const p = r.prs.find((x) => x.number === pr.number)!;
    p.headSha = sha.trim();
    p.reviews.push({ id: p.reviews.length + 1, user: CHECK_OWNER, state: "APPROVED", commit: sha.trim(), submittedAt: at, body: "" });
    p.state = "MERGED"; p.mergedAt = at;
    return null;
  });
  return { ok: true, lines: [
    `${CHECK_OWNER} (the Check Owner) approved pull request #${pr.number} at ${sha.trim().slice(0, 7)}.`,
    `A person merged it into ${pr.base}. (In real life that is you, in GitHub: gov never merges a governance pull request itself.)`,
    `Your governance clone is up to date with ${pr.base} (in real life: \`git pull\` there), so what the pull request changed now governs.`,
    "Next: run `gov close` again, and the project is archived.",
  ] };
}

/** `gov close` after the merge archives the project branch: it is gone from the sandbox's repository. */
function archived(d: ApproveDeps, head: string): boolean {
  const sha = git(d, ["rev-parse", "--verify", "-q", `refs/heads/${head}`], d.layout.bareGovRepo);
  return sha === null || /^git /.test(sha) || sha.trim() === "";
}

export function status(d: ApproveDeps): Done {
  const l = d.layout;
  if (!fs.existsSync(l.marker)) return { ok: false, why: "there is no sandbox here. `gov sandbox start` makes one." };
  const w = worldOf(d);
  const repo = w.repo(ORG, GOV_REPO);
  const projects = w.projectsOf(ORG);
  const lines = [`organization Acme · you are ${LOGIN} (Policy Owner) · Check Owner is ${CHECK_OWNER}`];
  if (projects.length === 0) lines.push("projects: none yet");
  for (const p of projects) lines.push(`project #${p.number} ${p.title} — ${p.closed ? "closed" : "open"}, ${p.items.length} item(s) on the board`);
  const prs = repo?.prs ?? [];
  for (const p of prs) lines.push(`pull request #${p.number} (${p.head} → ${p.base}): ${p.state === "MERGED" ? "approved and merged" : isApproved(p) ? "approved" : p.state === "OPEN" ? "open, waiting for approval" : "closed"}`);
  const open = prs.find((p) => p.state === "OPEN");
  const unarchived = prs.some((p) => p.state === "MERGED" && !archived(d, p.head));
  const todo = projects.filter((p) => !p.closed);
  let next: string;
  if (open) next = "gov sandbox approve   (the practice Check Owner approves and merges pull request #" + open.number + ")";
  else if (unarchived) next = "gov close   (again, to archive the project)";
  else if (todo.length === 0 && projects.length > 0) next = "done. All the practice projects are closed. `gov sandbox reset` starts over, `gov sandbox exit` deletes the sandbox.";
  else if (todo[0]?.number === 1 || projects.length === 0) next = "gov work   (open the project, then ask the agent: \"write a rule: a project is closed only after knowledge/review-note.md exists; run gov rules propose; close the project\")";
  else next = "gov work   (press s for \"you could start\", pick \"Update the user guide\" or \"Add a greeting page\" (that one has a code repository), ask the agent to do the work and close it. The rule you wrote will stop it until there is a review note)";
  lines.push(`next: ${next}`);
  return { ok: true, lines };
}
