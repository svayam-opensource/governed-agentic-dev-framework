// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** The fake gh's state store (plan T02.2): atomic writes, locking, and no lost update between processes. */
import { expect } from "chai";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../../../src/sandbox/fake-gh/store.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe("fake gh: store", function () {
  this.timeout(60000);
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "fakegh-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads a fallback when the file does not exist", () => {
    expect(new Store(dir).read("x.json", { a: 1 })).to.deep.equal({ a: 1 });
  });
  it("writes and reads back; leaves no temp or lock file", () => {
    const s = new Store(dir);
    s.write("repos/o__r.json", { n: 1 });
    expect(s.read("repos/o__r.json", null)).to.deep.equal({ n: 1 });
    s.update("repos/o__r.json", { n: 0 }, (st) => { st.n++; });
    expect(s.read<{ n: number }>("repos/o__r.json", { n: 0 }).n).to.equal(2);
    expect(fs.readdirSync(path.join(dir, "repos"))).to.deep.equal(["o__r.json"]);
  });
  it("a file that is not JSON is an error, not an empty state", () => {
    fs.writeFileSync(path.join(dir, "bad.json"), "{nope");
    expect(() => new Store(dir).read("bad.json", {})).to.throw();
  });
  it("refuses paths that leave the folder", () => {
    expect(() => new Store(dir).read("../x.json", {})).to.throw(/refusing/);
  });
  it("takes over a stale lock", () => {
    const lock = path.join(dir, "c.json.lock");
    fs.writeFileSync(lock, "");
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(lock, old, old);
    expect(new Store(dir).update("c.json", { n: 0 }, (s) => { s.n++; return s.n; })).to.equal(1);
  });
  it("releases the lock when the update throws", () => {
    const s = new Store(dir);
    expect(() => s.update("c.json", { n: 0 }, () => { throw new Error("boom"); })).to.throw("boom");
    expect(fs.existsSync(path.join(dir, "c.json.lock"))).to.equal(false);
  });
  it("four processes incrementing one counter lose no update", async () => {
    const per = 25;
    const run = () => new Promise<number>((resolve) => {
      const c = spawn(process.execPath, ["--import", "tsx", path.join(HERE, "store-writer.helper.ts"), dir, String(per)], { stdio: "ignore" });
      c.on("exit", (code) => resolve(code ?? 1));
    });
    const codes = await Promise.all([run(), run(), run(), run()]);
    expect(codes).to.deep.equal([0, 0, 0, 0]);
    expect(new Store(dir).read<{ n: number }>("counter.json", { n: 0 }).n).to.equal(4 * per);
  });
});
