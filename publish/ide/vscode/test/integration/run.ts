// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Runs the extension inside a real VS Code against the stub gov in test/stub, put first on PATH.
 *
 * VSCODE_TEST_VERSION picks the editor build (default: stable). CI also runs the oldest one engines.vscode
 * promises, so "works in Cursor and Windsurf" rests on a tested floor rather than a number in package.json.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const root = path.resolve(__dirname, "../../..");
  const stubDir = path.join(root, "test", "stub");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "governed-it-"));
  const state = path.join(scratch, "state");
  fs.mkdirSync(state);
  const log = path.join(scratch, "gov.log");
  fs.writeFileSync(log, "");
  try {
    await runTests({
      version: process.env.VSCODE_TEST_VERSION || "stable",
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, "suite", "index"),
      launchArgs: ["--disable-extensions", "--disable-workspace-trust", "--user-data-dir", path.join(scratch, "user-data")],
      extensionTestsEnv: {
        PATH: `${stubDir}${path.delimiter}${process.env.PATH ?? ""}`,
        GOV_STUB_LOG: log,
        GOV_STUB_STATE: state,
      },
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
