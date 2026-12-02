// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import assert from "node:assert/strict";
import { ALWAYS_CURRENT, ALWAYS_NEW, CURRENT, NEW, presetWindow, readWindowPick } from "../../src/core/window";

describe("window: where a project opens (F197 ruling)", () => {
  it("reuses a window with no folder open, whatever the setting", () => {
    for (const s of ["ask", "new", "current", undefined, "junk"]) assert.equal(presetWindow(s, false), "current");
  });

  it("follows a remembered setting when a folder is open", () => {
    assert.equal(presetWindow("new", true), "new");
    assert.equal(presetWindow("current", true), "current");
  });

  it("asks when a folder is open and the setting is ask, missing or unknown", () => {
    for (const s of ["ask", undefined, "junk"]) assert.equal(presetWindow(s, true), undefined);
  });

  it("reads each button; only the Always ones are remembered", () => {
    assert.deepEqual(readWindowPick(NEW), { where: "new" });
    assert.deepEqual(readWindowPick(CURRENT), { where: "current" });
    assert.deepEqual(readWindowPick(ALWAYS_NEW), { where: "new", remember: "new" });
    assert.deepEqual(readWindowPick(ALWAYS_CURRENT), { where: "current", remember: "current" });
    assert.equal(readWindowPick(undefined), undefined);
  });
});
