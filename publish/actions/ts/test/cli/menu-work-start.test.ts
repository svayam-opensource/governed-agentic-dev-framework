// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import { expect } from "chai";
import { askWorkStart } from "../../src/cli/menu-work-start.js";

/** An asker that answers from a script and records every question; running out of answers is a test failure. */
function io(answers: readonly string[]) {
  const asked: string[] = [];
  const lines: string[] = [];
  const queue = [...answers];
  return {
    asked, lines,
    io: {
      prompt: async (q: string) => {
        asked.push(q);
        const a = queue.shift();
        if (a === undefined) throw new Error(`no answer scripted for ${JSON.stringify(q)}`);
        return a;
      },
      print: (l: string) => { lines.push(l); },
    },
  };
}

describe("menu Work: continue a project, or start from issues (gadf#479)", () => {
  it("inside a project: Enter continues it — what Work always did", async () => {
    const t = io([""]);
    expect(await askWorkStart(t.io, "PRJ-143-gov-bugs")).to.deep.equal({ kind: "project", current: true });
    expect(t.lines.join("\n")).to.include("1) continue PRJ-143-gov-bugs   (Enter)");
    expect(t.asked).to.have.length(1);
  });

  it("inside a project, another project can be started or continued too — the same choices as at the org home", async () => {
    const t = io(["2"]);
    expect(await askWorkStart(t.io, "PRJ-143-gov-bugs")).to.deep.equal({ kind: "project", current: false });
    const shown = t.lines.join("\n");
    expect(shown).to.include("2) start or continue another project");
    expect(shown).to.include("3) start from issue(s)");
  });

  it("outside a project there is nothing to continue: the list starts at the project list (Enter)", async () => {
    const t = io(["1"]);
    expect(await askWorkStart(t.io)).to.deep.equal({ kind: "project", current: false });
    const shown = t.lines.join("\n");
    expect(shown).to.include("1) start or continue a project   (Enter)");
    expect(shown).to.include("2) start from issue(s)");
    expect(shown).to.not.include("continue PRJ");
  });

  it("`i` means issues in either context, whatever its number", async () => {
    expect(await askWorkStart(io(["i", "4"]).io, "PRJ-1-x")).to.deep.equal({ kind: "issues", naming: { pick: true } });
    expect(await askWorkStart(io(["i", "4"]).io)).to.deep.equal({ kind: "issues", naming: { pick: true } });
  });

  it("0 goes back to the menu", async () => {
    expect(await askWorkStart(io(["0"]).io, "PRJ-1-x")).to.deep.equal({ kind: "back" });
  });

  it("typed references become refs, exactly as `gov work api#12,api#13` would pass them", async () => {
    expect(await askWorkStart(io(["2", "1", " api#12,api#13 "]).io)).to.deep.equal({ kind: "issues", naming: { refs: "api#12,api#13" } });
  });

  it("a search becomes a query, in the tracker's own language", async () => {
    expect(await askWorkStart(io(["2", "2", 'label:bug milestone:"v3"']).io)).to.deep.equal({ kind: "issues", naming: { query: 'label:bug milestone:"v3"' } });
  });

  it("a parent becomes parent", async () => {
    expect(await askWorkStart(io(["2", "3", "api#50"]).io)).to.deep.equal({ kind: "issues", naming: { parent: "api#50" } });
  });

  it("the picker asks nothing more here — the executor lists and asks", async () => {
    const t = io(["2", "4"]);
    expect(await askWorkStart(t.io)).to.deep.equal({ kind: "issues", naming: { pick: true } });
    expect(t.asked).to.have.length(2);
  });

  it("an empty follow-up goes back to the ways; Enter there goes back to the first question", async () => {
    const t = io(["3", "1", "", "", "1"]);
    expect(await askWorkStart(t.io, "PRJ-1-x")).to.deep.equal({ kind: "project", current: true });
    expect(t.asked.filter((q) => q.includes("Choose [1]"))).to.have.length(2);
  });

  it("an unknown answer asks again at the same level", async () => {
    const t = io(["x", "2", "9", "1", "api#1"]);
    expect(await askWorkStart(t.io)).to.deep.equal({ kind: "issues", naming: { refs: "api#1" } });
    expect(t.lines.filter((l) => l.includes("unknown choice"))).to.have.length(2);
  });
});
