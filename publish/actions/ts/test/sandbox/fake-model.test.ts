// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The sandbox's practice model: sentence shapes in, rule rows out, and its approval in governance.yaml. */
import { expect } from "chai";
import { answer, rowsOf, sentencesOf } from "../../src/sandbox/fake-model/model.js";
import { withPracticeModel } from "../../src/sandbox/create.js";
import { parseGovernance, modelSettings } from "../../src/config/governance.js";

const check = (prose: string) => rowsOf(prose)[0]!.checks?.[0];

describe("sandbox practice model", () => {
  it("splits a clause into sentences and drops the heading", () => {
    expect(sentencesOf("## 11. X\n\nOne thing. Another `a.md` thing.")).to.deep.equal(["One thing.", "Another `a.md` thing."]);
  });

  it("a file that must exist → file-required, bound to gov close", () => {
    const c = check("A project is closed only after it has a review note: `knowledge/review-note.md`.")!;
    expect(c.action).to.equal("gov-builtin/file-required");
    expect(c.on).to.deep.equal({ resource: "gov.verb", event: "close" });
    expect(c.with).to.deep.equal({ require: "knowledge/review-note.md" });
  });

  it("a line the file must contain → content-required with a pattern", () => {
    const c = check("The note `knowledge/review-note.md` contains the line `Reviewed by:`.")!;
    expect(c.action).to.equal("gov-builtin/content-required");
    expect(c.with).to.deep.equal({ file: "knowledge/review-note.md", pattern: "Reviewed by:" });
  });

  it("headings the file must have → content-required with sections", () => {
    const c = check("Lessons are in `knowledge/lessons.md` with the sections `## What went well` and `## What to improve`.")!;
    expect(c.with).to.deep.equal({ file: "knowledge/lessons.md", sections: ["## What went well", "## What to improve"] });
  });

  it("front matter keys on a folder of notes, with an exception → frontmatter-required", () => {
    const c = check("Every note in `knowledge/` (except todo.md) starts with front matter that has a `title` and an `owner`.")!;
    expect(c.action).to.equal("gov-builtin/frontmatter-required");
    expect(c.with).to.deep.equal({ paths: ["knowledge/*.md"], exclude: ["knowledge/todo.md"], keys: ["title", "owner"] });
  });

  it("a branch name rule → naming; a folder scope rule → path-scope", () => {
    expect(check("A project is closed only when its branch name starts with `BRNCH-`.")!.with).to.deep.equal({ subject: "branch", pattern: "^BRNCH-" });
    expect(check("A project folder holds only `agent.md` and `knowledge/`.")!.with).to.deep.equal({ writable: ["agent.md", "knowledge/**"] });
  });

  it("a sentence it cannot bind becomes a rule with no check, and the level is read from the words", () => {
    const [soft, hard] = rowsOf("Be kind in reviews. Nobody ever pushes to main, no exceptions.");
    expect(soft!.checks).to.equal(undefined);
    expect(soft!.level).to.equal("C03");
    expect(hard!.level).to.equal("C01");
  });

  it("answers a gov request with adds for new prose, keeps for unchanged rules, revises and retires otherwise", () => {
    const req = (prose: string, existing: unknown[]) =>
      `SYSTEM\n\n---\n\nSECTION 11 of p (sha x) — the prose, exactly as written:\n<<<\n${prose}\n>>>\n\nDATA (JSON):\n${JSON.stringify({ existing_rules: existing, catalog: {} }, null, 2)}\n\nReply with the JSON object only.`;
    const added = JSON.parse(answer(req("## 11. T\n\nIt needs `a/b.md`.", []))) as { verdicts: Array<{ kind: string }> };
    expect(added.verdicts.map((v) => v.kind)).to.deep.equal(["add"]);
    const row = rowsOf("It needs `a/b.md`.")[0]!;
    const kept = JSON.parse(answer(req("It needs `a/b.md`.", [{ id: "GOV-X-1", expectation: row.expectation, checks: row.checks }]))) as { verdicts: Array<{ kind: string; id?: string }> };
    expect(kept.verdicts).to.deep.equal([{ kind: "keep", id: "GOV-X-1" }]);
    const changed = JSON.parse(answer(req("It needs `c/d.md`.", [{ id: "GOV-X-1", expectation: row.expectation, checks: row.checks }]))) as { verdicts: Array<{ kind: string }> };
    expect(changed.verdicts.map((v) => v.kind)).to.deep.equal(["revise"]);
    const gone = JSON.parse(answer(req("", [{ id: "GOV-X-1", expectation: "x" }]))) as { verdicts: Array<{ kind: string }> };
    expect(gone.verdicts.map((v) => v.kind)).to.deep.equal(["retire"]);
  });

  it("governance.yaml approves it as the command provider, and gov reads that back", () => {
    const yaml = ["models:", "  propose:", "    provider: \"\"", "    model: \"\"", "  command: \"\"", ""].join("\n");
    const out = withPracticeModel(yaml, "C:\\n\\node.exe", "C:\\x\\main.js");
    const s = modelSettings(parseGovernance(out));
    expect(s.provider).to.equal("command");
    expect(s.command).to.equal('"C:/n/node.exe" "C:/x/main.js"');
  });
});
