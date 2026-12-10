// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
//
// AN OLDER IBM BOB CANNOT TAKE THE FIRST MESSAGE (PRJ-121 F236, Policy Owner ruling 2026-12-10). bob 2.0.2 refused
// `bob <prompt>` ("too many arguments. Expected 0 arguments but got 1") and the launch died. gov now reads
// `bob --help`: a release with no prompt argument opens `bob chat`, with the protocol on the clipboard to paste.
import { expect } from "chai";
import { agentLaunchSpec } from "../../src/cli/work-flow.js";
import { clipboardCommands, copyToClipboard } from "../../src/cli/clipboard.js";

// `bob --help`, bob 2.0.2 (the Policy Owner's laptop, 2026-12-10) — options only, no prompt argument.
const HELP_2_0_2 = `Usage: bob [options] [command]

Bob in your terminal

Options:
  -v, --version              Show current version number
  -p, --prompt <prompt>      Prompt to send to the agent
  -r, --resume [task-id]     Open the resume picker, or resume a specific task
  -h, --help                 display help for command

Commands:
  chat [options]             Launch the interactive terminal UI client
`;
// bob 2.1.0 adds the argument (F196): "prompt  Prompt to start an interactive session".
const HELP_2_1_0 = `Usage: bob [options] [command] [prompt]

Arguments:
  prompt                     Prompt to start an interactive session

Options:
  -p, --prompt <prompt>      Prompt to send to the agent
`;

const exists = (): boolean => true;
const bob = (help: string | null) => agentLaunchSpec("ibm-bob", "/proj", "GO", {}, undefined, exists, "darwin", () => help);

describe("IBM Bob, older release: open it empty and hand over the protocol by clipboard (PRJ-121 F236)", () => {
  it("bob 2.0.2: `bob chat`, the protocol to paste, and how to update", () => {
    const s = bob(HELP_2_0_2)!;
    expect(s.cmd).to.equal("bob");
    expect(s.args).to.deep.equal(["chat"]);
    expect(s.promptToPaste).to.equal("GO");
    expect(s.promptArgvUsed).to.equal(undefined);
    expect(s.clipboardPrompt?.tool).to.equal("IBM Bob");
    expect(s.clipboardPrompt?.updateHint).to.equal("curl -fsSL https://bob.ibm.com/download/bobshell.sh | bash");
  });

  it("bob 2.1.0: the protocol as its first message, as before (F196)", () => {
    const s = bob(HELP_2_1_0)!;
    expect(s.args).to.deep.equal(["GO"]);
    expect(s.promptArgvUsed).to.equal(true);
    expect(s.clipboardPrompt).to.equal(undefined);
  });

  it("help unreadable: no guess from silence — the 2.1 launch, so Bob says itself what is wrong", () => {
    expect(bob(null)!.args).to.deep.equal(["GO"]);
  });

  it("with a key, -p is used and the help is never read", () => {
    let asked = false;
    const s = agentLaunchSpec("ibm-bob", "/proj", "GO", { BOB_API_KEY: "k" }, undefined, exists, "darwin", () => { asked = true; return HELP_2_0_2; })!;
    expect(s.args).to.deep.equal(["-p", "GO"]);
    expect(asked).to.equal(false);
  });
});

describe("clipboard (PRJ-121 F236)", () => {
  it("each platform's own tool", () => {
    expect(clipboardCommands("darwin", {}).map((c) => c[0])).to.deep.equal(["pbcopy"]);
    expect(clipboardCommands("win32", {}).map((c) => c[0])).to.deep.equal(["clip"]);
    expect(clipboardCommands("linux", { WAYLAND_DISPLAY: "w" }).map((c) => c[0])).to.deep.equal(["wl-copy", "xclip", "xsel"]);
    expect(clipboardCommands("linux", {}).map((c) => c[0])).to.deep.equal(["xclip", "xsel"]);
  });

  it("first tool that works wins; none → false, so the caller prints the text", () => {
    const tried: string[] = [];
    expect(copyToClipboard("T", "linux", {}, (c) => { tried.push(c); return c === "xsel"; })).to.equal(true);
    expect(tried).to.deep.equal(["xclip", "xsel"]);
    expect(copyToClipboard("T", "linux", {}, () => false)).to.equal(false);
  });
});
