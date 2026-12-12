// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import { nodeRunner } from "../../src/core/runner";

describe("runner: the real process seam", () => {
  it("a missing executable is reported as not found, not as a crash", async () => {
    const r = await nodeRunner().run("governed-test-no-such-binary", ["ide", "status"]);
    assert.equal(r.notFound, true);
  });

  it("keeps stdout and stderr apart", async () => {
    const r = await nodeRunner().run(process.execPath, ["-e", "process.stdout.write('{}');process.stderr.write('progress')"]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "{}");
    assert.equal(r.stderr, "progress");
  });
});
