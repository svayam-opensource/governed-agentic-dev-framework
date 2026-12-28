// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * After `gov merge`: the offer to close a project started from issues (gadf#479 slice 4, PRJ-143 D1·7). Offered only
 * for such a project, only when every issue on its board is closed, and never acted on without a yes.
 */
import { expect } from "chai";
import { offerClose, type OfferCloseDeps } from "../../src/cli/offer-close.js";
import { createMemoryWorkTracker, type MemoryWorkTracker } from "../../src/adapters/memory/work-tracker.js";
import { STARTED_FROM_ISSUES_LABEL } from "../../src/project/start-from-issues.js";
import { fail } from "../../src/ports/result.js";
import type { ProjectRef } from "../../src/ports/work-tracker.js";

const B: ProjectRef = { owner: "acme", number: 12 };
const GOV = { owner: "acme", name: "acme-gov" }, API = { owner: "acme", name: "api" };

interface World { tracker: MemoryWorkTracker; anchorUrl: string; issues: string[]; out: string[]; closes: number; deps: (o?: Partial<OfferCloseDeps> & { labels?: string[]; answers?: string[] }) => OfferCloseDeps }

async function world(n = 2): Promise<World> {
  const tracker = createMemoryWorkTracker({ projects: [{ ref: B, title: "PRJ-12 · api-1-fix-login" }] });
  const a = await tracker.create(GOV, { title: "anchor", body: "", assignee: "alice", labels: ["anchor", STARTED_FROM_ISSUES_LABEL] }, [B]);
  if (!a.ok) throw new Error(a.reason);
  const issues: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await tracker.create(API, { title: `t${i}`, body: "", assignee: "alice" }, [B]);
    if (!r.ok) throw new Error(r.reason);
    issues.push(r.value.url);
  }
  const w: World = {
    tracker, anchorUrl: a.value.url, issues, out: [], closes: 0,
    deps: (o = {}) => {
      const answers = [...(o.answers ?? [])];
      return {
        tracker,
        anchor: () => ({ url: w.anchorUrl, labels: o.labels ?? ["anchor", STARTED_FROM_ISSUES_LABEL] }),
        interactive: true,
        prompt: async (q): Promise<string | null> => { w.out.push(`? ${q}`); return answers.shift() ?? ""; },
        print: (l) => w.out.push(l),
        runClose: async () => { w.closes++; return 0; },
        ...o,
      };
    },
  };
  return w;
}
const closeAll = (w: World): void => { for (const u of w.issues) w.tracker.closeItem({ url: u }); };

describe("gov merge → offer to close a project started from issues (gadf#479 slice 4)", () => {
  it("offers once the last issue is closed — the anchor itself stays open and does not count; Enter means yes", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose(w.deps({ answers: [""] }), B)).to.equal(0);
    expect(w.closes).to.equal(1);
    expect(w.out).to.include("? Close the project now? [Y/n]: ");
  });

  it("says nothing while an issue is still open", async () => {
    const w = await world();
    w.tracker.closeItem({ url: w.issues[0]! });
    expect(await offerClose(w.deps(), B)).to.equal(null);
    expect(w.out).to.deep.equal([]);
    expect(w.closes).to.equal(0);
  });

  it("an ordinary project — no from-issues label on its anchor — is never offered the close", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose(w.deps({ labels: ["anchor"] }), B)).to.equal(null);
    expect(w.out).to.deep.equal([]);
  });

  it("'n' leaves it open and says how to close it later", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose(w.deps({ answers: ["n"] }), B)).to.equal(null);
    expect(w.closes).to.equal(0);
    expect(w.out.join("\n")).to.contain("Close it later with:  gov close");
  });

  it("an answer that could not be read is NO — never the Enter-means-yes default (live run, 2026-12-28)", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose({ ...w.deps(), prompt: async () => null }, B)).to.equal(null);
    expect(w.closes).to.equal(0);
    expect(w.out.join("\n")).to.contain("No answer was read — the project is left open");
  });

  it("without a terminal it only says so — it never closes unasked", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose(w.deps({ interactive: false }), B)).to.equal(null);
    expect(w.closes).to.equal(0);
    expect(w.out.join("\n")).to.contain("Close the project when you are ready:  gov close");
    expect(w.out.some((l) => l.startsWith("? "))).to.equal(false);
  });

  it("gov close's own exit code is returned when it ran (its gates may still refuse)", async () => {
    const w = await world();
    closeAll(w);
    expect(await offerClose({ ...w.deps({ answers: ["y"] }), runClose: async () => 1 }, B)).to.equal(1);
  });

  it("a board it cannot read is one line, and no offer — the merge stands", async () => {
    const w = await world();
    const deps = { ...w.deps(), tracker: { items: async () => fail("unreachable: offline") } };
    expect(await offerClose(deps, B)).to.equal(null);
    expect(w.out.join("\n")).to.contain("could not read board #12");
  });
});
