// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import { mismatchMessage, readAnswer } from "../../src/core/contract";
import { answer, failure } from "./stub-runner";

describe("contract: reading one gov ide answer", () => {
  it("reads an ok answer without contract and ok", () => {
    const o = readAnswer<{ org: string }>(answer({ ok: true, org: "acme" }));
    assert.deepEqual(o, { kind: "ok", value: { org: "acme" } });
  });

  it("reads needs-seed's consent only when it is whole", () => {
    const whole = { title: "T", text: "X", confirm: "C" };
    const o = readAnswer(failure("needs-seed", "m", {}, undefined, { consent: whole }));
    assert.ok(o.kind === "error" && o.error.consent);
    assert.deepEqual(o.kind === "error" && o.error.consent, whole);
    const p = readAnswer(failure("needs-seed", "m", {}, undefined, { consent: { title: "T", text: "" } }));
    assert.equal(p.kind === "error" && p.error.consent, undefined);
  });

  it("reads an error in the contract's shape, keeping the extra fields", () => {
    const o = readAnswer(failure("needs-seed", "not started", { project: "PRJ-4-x" }, "gov ide open PRJ-4-x --seed"));
    assert.equal(o.kind, "error");
    if (o.kind !== "error") return;
    assert.equal(o.error.code, "needs-seed");
    assert.equal(o.error.fix, "gov ide open PRJ-4-x --seed");
    assert.deepEqual(o.extra, { project: "PRJ-4-x" });
    assert.equal(o.exit, 1);
  });

  it("takes the JSON line even when something else reached stdout first", () => {
    const o = readAnswer({ code: 0, stdout: "stray progress\n{\"contract\":1,\"ok\":true,\"x\":1}\n", stderr: "", notFound: false });
    assert.deepEqual(o, { kind: "ok", value: { x: 1 } });
  });

  it("says gov is missing when there is no gov to run", () => {
    assert.deepEqual(readAnswer({ code: null, stdout: "", stderr: "", notFound: true }), { kind: "gov-missing" });
  });

  it("no JSON at all: a gov from before the contract — upgrade gov", () => {
    const o = readAnswer({ code: 2, stdout: "", stderr: "gov: unknown command 'ide'\n", notFound: false });
    assert.equal(o.kind, "contract-mismatch");
    if (o.kind !== "contract-mismatch") return;
    assert.equal(o.upgrade, "gov");
    assert.equal(o.got, null);
    assert.match(mismatchMessage(o), /upgrade gov/i);
  });

  it("a newer contract: the plugin needs updating", () => {
    const o = readAnswer({ code: 0, stdout: "{\"contract\":2,\"ok\":true}\n", stderr: "", notFound: false });
    assert.equal(o.kind, "contract-mismatch");
    if (o.kind !== "contract-mismatch") return;
    assert.equal(o.upgrade, "plugin");
    assert.match(mismatchMessage(o), /Update the Governed extension/);
  });

  it("an older or missing contract number: gov needs upgrading", () => {
    for (const stdout of ["{\"contract\":0,\"ok\":true}", "{\"ok\":true}"]) {
      const o = readAnswer({ code: 0, stdout, stderr: "", notFound: false });
      assert.equal(o.kind === "contract-mismatch" && o.upgrade, "gov");
    }
  });
});
