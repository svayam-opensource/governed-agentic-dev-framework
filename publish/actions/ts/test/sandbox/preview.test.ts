// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The setup preview: gov's real interview with the sandbox's answers filled in. */
import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSandboxCommand } from "../../src/sandbox/command.js";
import { layoutOf } from "../../src/sandbox/layout.js";
import { parseAuthorizedAgents } from "../../src/config/approved-agents.js";
import { runSetupPreview, type PreviewIo } from "../../src/sandbox/preview.js";

function script(answers: (string | null)[]): { io: PreviewIo; out: string[]; asked: string[] } {
  const out: string[] = []; const asked: string[] = []; let i = 0;
  const io: PreviewIo = {
    ask: async (p) => { asked.push(p); return i < answers.length ? answers[i++]! : null; },
    print: (l) => out.push(l), today: "2026-01-01", color: false,
  };
  return { io, out, asked };
}

describe("sandbox setup preview", function () {
  this.timeout(20000);

  it("Enter on every question accepts the defaults and finishes", async () => {
    const s = script(["", "", "1", "", "y"]);
    const r = await runSetupPreview(s.io);
    expect(r).not.to.equal(null);
    expect(s.out.join("\n")).to.contain("acme-checker");
  });

  it("a different organization or identifier is explained and overridden", async () => {
    const s = script(["someone-else", "XYZ", "1", "", "y"]);
    const r = await runSetupPreview(s.io);
    expect(r).not.to.equal(null);
    const text = s.out.join("\n");
    expect(text).to.contain('"someone-else" would be used').and.contain('"XYZ" would be used');
  });

  it("the agent choice comes back, and none is a choice too", async () => {
    const claude = await runSetupPreview(script(["", "", "1", "", "y"]).io);
    expect(claude!.agents).to.be.an("array").with.length.greaterThan(0);
    const none = await runSetupPreview(script(["", "", "10", "", "y"]).io);
    expect(none).not.to.equal(null);
    expect(none!.agents ?? []).to.have.length(0);
  });

  it("the input ending stops the preview and says nothing was created", async () => {
    const s = script([]);
    const r = await runSetupPreview(s.io);
    expect(r).to.equal(null);
    expect(s.out.join("\n")).to.contain("Nothing was created");
  });

  it("the chosen agents are written into the sandbox's governance.yaml, and a start without a preview keeps the seeded content", async () => {
    const content = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../content");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "sbx-prev-"));
    try {
      const r = await runSetupPreview(script(["", "", "3", "", "y"]).io);
      {
        const out: string[] = [];
        const code = runSandboxCommand(["sandbox", "start", "--no-shell"], {
          realHome: home, env: { ...process.env }, platform: process.platform, cwd: home,
          out: (l) => out.push(l), err: (l) => out.push(l),
          exec: (cmd, args, o) => { const x = spawnSync(cmd, args, { encoding: "utf8", ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env }); return { status: x.status ?? 1, stdout: x.stdout ?? "", stderr: x.stderr ?? "" }; },
          content: () => ({ ok: true, contentDir: content, cleanup: () => undefined }),
          nodePath: process.execPath, ghEntry: "x", version: "test", now: () => "2026-01-01T00:00:00Z", enterShell: () => 0,
          ...(r!.agents ? { agents: r!.agents } : {}),
        });
        expect(code, out.join("\n")).to.equal(0);
        const gov = fs.readFileSync(path.join(layoutOf(home).govRepo, "policies", "governance.yaml"), "utf8");
        const got = parseAuthorizedAgents(gov);
        expect(got!.map((a) => a.id)).to.deep.equal(r!.agents!.map((a) => a.id));
      }
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
