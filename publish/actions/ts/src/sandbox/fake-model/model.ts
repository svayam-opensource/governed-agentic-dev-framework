// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE SANDBOX'S PRACTICE "MODEL" — what `gov rules propose` talks to inside the sandbox, with no network and no key.
 *
 * Real organizations approve an AI model in `policies/governance.yaml`; `gov rules propose` sends it a changed policy
 * section and it answers with rule rows. The sandbox approves THIS program through gov's own `command` provider
 * (`models.command`): gov writes the request on stdin, this reads it, and writes the reply on stdout. gov's side is the
 * real one: the same prompt, the same strict parsing, the same writers.
 *
 * It understands a few plain sentence shapes, nothing more (it is a practice partner, not a language model):
 *   - "... `knowledge/note.md` ..."                      → the file must exist           (file-required)
 *   - "... contains the line `Reviewed by:` ..."         → the file must carry the line  (content-required)
 *   - "... the sections `## A` and `## B` ..."           → the file has those headings   (content-required)
 *   - "... front matter ... `title` and `owner`" ...     → notes carry those keys        (frontmatter-required)
 *   - "... branch ... starts with `BRNCH-`"              → naming                        (naming)
 *   - "... holds only `agent.md` and `knowledge/`"       → nothing else in the folder    (path-scope)
 * Any other sentence becomes a rule with no check (advisory), so the learner sees what an unbound rule looks like.
 * Every rule is bound to `gov close`, the one gate gov hands to an organization's own checks.
 *
 * Pure: a request text in, a reply text out.
 */

interface Row {
  expectation: string;
  actor: string[];
  level: string;
  checks?: Array<{ on: { resource: string; event: string }; action: string; with: Record<string, unknown>; on_miss: string }>;
}
interface ExistingRule { id: string; expectation: string; checks?: unknown }

const ticks = (s: string): string[] => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
const isPath = (t: string): boolean => /[./]/.test(t) && !t.startsWith("#") && !t.endsWith(":");
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentences of a clause: the heading is dropped, the rest split at sentence ends. */
export function sentencesOf(prose: string): string[] {
  const body = prose.split(/\r?\n/).filter((l) => !/^\s*#{1,6}\s/.test(l)).join(" ");
  return body.split(/(?<=[.!?])\s+(?=[A-Z`])/).map((s) => s.trim()).filter(Boolean);
}

function actorOf(s: string): string[] {
  const agent = /\bagents?\b/i.test(s);
  const human = /\b(people|humans?|person|owner)\b/i.test(s);
  if (agent && !human) return ["agent"];
  if (human && !agent) return ["human"];
  return ["everyone"];
}

function levelOf(s: string): string {
  if (/\b(never|no exceptions|under no circumstances)\b/i.test(s)) return "C01";
  return "C03";
}

function checkOf(s: string): NonNullable<Row["checks"]>[number] | null {
  const t = ticks(s);
  const paths = t.filter(isPath);
  const on = { resource: "gov.verb", event: "close" };
  const bound = (action: string, w: Record<string, unknown>) => ({ on, action: `gov-builtin/${action}`, with: w, on_miss: "fail" });

  if (/front ?matter/i.test(s)) {
    const keys = t.filter((x) => !isPath(x) && !x.startsWith("#"));
    const dir = paths.find((p) => p.endsWith("/"));
    const file = paths.find((p) => !p.endsWith("/"));
    if (keys.length && (dir || file)) {
      const ex = /except\s+`?([\w./-]+)`?/i.exec(s)?.[1];
      const base = dir ?? file!.slice(0, file!.lastIndexOf("/") + 1);
      return bound("frontmatter-required", {
        paths: [dir ? `${dir}*.md` : file],
        ...(ex ? { exclude: [ex.includes("/") ? ex : `${base}${ex}`] } : {}),
        keys,
      });
    }
  }
  const headings = t.filter((x) => x.startsWith("#"));
  if (headings.length && paths.length) return bound("content-required", { file: paths[0], sections: headings });
  const line = /(?:contains|carries|has|includes)\s+the\s+line\s+`([^`]+)`/i.exec(s)?.[1];
  if (line && paths.length) return bound("content-required", { file: paths[0], pattern: line });
  const naming = /\b(branch|project id)\b[^`]*?\b(starts with|matches)\s+`([^`]+)`/i.exec(s);
  if (naming) {
    const subject = naming[1]!.toLowerCase() === "branch" ? "branch" : "project_id";
    return bound("naming", { subject, pattern: naming[2]!.toLowerCase() === "starts with" ? `^${escapeRe(naming[3]!)}` : naming[3] });
  }
  if (/\b(holds only|only holds|nothing else than|only contains)\b/i.test(s) && t.length) {
    return bound("path-scope", { writable: t.map((x) => (x.endsWith("/") ? `${x}**` : x)) });
  }
  if (paths.length && /\b(exists?|holds|has|needs|note|written|writes|create)\b/i.test(s)) {
    return bound("file-required", { require: paths[0] });
  }
  return null;
}

/** The rule rows a section's prose asks for, in order. */
export function rowsOf(prose: string): Row[] {
  return sentencesOf(prose).map((s) => {
    const c = checkOf(s);
    return { expectation: s, actor: actorOf(s), level: levelOf(s), ...(c ? { checks: [c] } : {}) };
  });
}

/** One reply for one request: the prose and the section's existing rules are read out of the request text. */
export function answer(request: string): string {
  const prose = /<<<\r?\n([\s\S]*?)\r?\n>>>/.exec(request)?.[1] ?? "";
  const dataAt = request.indexOf("DATA (JSON):");
  let existing: ExistingRule[] = [];
  if (dataAt >= 0) {
    const from = request.indexOf("{", dataAt);
    const ends = ["\n\nINTERVIEW SO FAR", "\n\nYOUR PREVIOUS REPLY", "\n\nReply with the JSON object only."]
      .map((m) => request.indexOf(m, from)).filter((i) => i >= 0);
    const to = ends.length ? Math.min(...ends) : request.length;
    try {
      const data = JSON.parse(request.slice(from, to)) as { existing_rules?: ExistingRule[] };
      existing = data.existing_rules ?? [];
    } catch {
      existing = []; // an unreadable DATA block: treat the section as having no rules yet, gov re-checks the reply
    }
  }
  const wanted = rowsOf(prose);
  const verdicts: unknown[] = [];
  const n = Math.max(existing.length, wanted.length);
  for (let i = 0; i < n; i++) {
    const old = existing[i];
    const row = wanted[i];
    if (old && row) {
      const same = old.expectation === row.expectation && JSON.stringify(old.checks ?? null) === JSON.stringify(row.checks ?? null);
      verdicts.push(same ? { kind: "keep", id: old.id } : { kind: "revise", id: old.id, row });
    } else if (old) verdicts.push({ kind: "retire", id: old.id });
    else if (row) verdicts.push({ kind: "add", row });
  }
  return JSON.stringify({ verdicts, ownership: [], questions: [] });
}
