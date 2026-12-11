// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The output vocabulary (#204). What is worth pinning is not the escape codes — it is that the
 * meaning survives without them, because colour is the part most likely to be absent.
 */
import { expect } from "chai";
import { useColor, paint, reporter, wrap } from "../../src/cli/format.js";
import { actLine, visibleLength } from "../../src/cli/format.js";

const ARROW = "\u2192", TICK = "\u2713", CROSS = "\u2717";
// F239 (ruled 2026-12-11): orange for gov's own voice, bold cyan only for what the person must answer or do.
const ASK = "\u001b[1;36m", MARK = "\u001b[38;5;208m", HEAD = "\u001b[1;38;5;208m", RED = "\u001b[31m", RESET = "\u001b[0m";

describe("gov-work — when colour is used (#204)", () => {
  it("a terminal gets it; a pipe or a log file does not", () => {
    expect(useColor({ isTty: true, env: {} })).to.equal(true);
    expect(useColor({ isTty: false, env: {} })).to.equal(false);
  });

  it("NO_COLOR is obeyed even on a terminal — it is not a preference to override", () => {
    expect(useColor({ isTty: true, env: { NO_COLOR: "1" } })).to.equal(false);
    expect(useColor({ isTty: true, env: { NO_COLOR: "" } }), "set-but-empty still means no").to.equal(false);
  });

  it("TERM=dumb is the terminal saying the same thing", () => {
    expect(useColor({ isTty: true, env: { TERM: "dumb" } })).to.equal(false);
  });

  it("FORCE_COLOR wins, both ways — CI writes to a pipe and still wants it", () => {
    expect(useColor({ isTty: false, env: { FORCE_COLOR: "1" } })).to.equal(true);
    expect(useColor({ isTty: true, env: { FORCE_COLOR: "0" } })).to.equal(false);
    expect(useColor({ isTty: true, env: { FORCE_COLOR: "1", NO_COLOR: "1" } }), "explicit beats implicit").to.equal(true);
  });
});

describe("gov-work — the two marks (#204)", () => {
  const plain = reporter(false);

  it("one mark for under way, one for true now, one for did not happen — each survives with no colour", () => {
    expect(plain.step("Fetching the latest version...")).to.equal(`  ${ARROW} Fetching the latest version...`);
    expect(plain.ok("Bob Shell 2.0.2 installed")).to.equal(`  ${TICK} Bob Shell 2.0.2 installed`);
    expect(plain.fail("integrity check failed")).to.equal(`  ${CROSS} integrity check failed`);
  });

  it("a phase is set off by blank lines — the reader's 'where am I'", () => {
    expect(plain.phase("Verifying Package Integrity")).to.deep.equal(["", "Verifying Package Integrity", ""]);
  });

  it("colour carries the same distinction, never a different one", () => {
    const c = reporter(true);
    // F239: the under-way arrow is the terminal's own colour; ✓ and ! are orange; ✗ stays red; a phase is bold orange.
    expect(c.step("x")).to.not.contain("\u001b");
    expect(c.ok("x")).to.contain(MARK);
    expect(c.warn("x")).to.contain(MARK);
    expect(c.fail("x")).to.contain(RED);
    expect(c.phase("T")[1]).to.contain(HEAD);
    for (const line of [c.ok("x"), c.fail("x")]) expect(line).to.contain(RESET);
  });

  it("stripping the codes gives back exactly the plain form — the MARK is the meaning", () => {
    const c = reporter(true);
    // eslint-disable-next-line no-control-regex
    const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "");
    expect(strip(c.step("x"))).to.equal(plain.step("x"));
    expect(strip(c.ok("x"))).to.equal(plain.ok("x"));
    expect(strip(c.fail("x"))).to.equal(plain.fail("x"));
    expect(c.phase("T").map(strip)).to.deep.equal(plain.phase("T"));
    expect(c.complete("Done").map(strip)).to.deep.equal(plain.complete("Done"));
  });

  it("paint is the only place a code is written, and it no-ops when off", () => {
    expect(paint("x", "mark", false)).to.equal("x");
    expect(paint("x", "mark", true)).to.equal(`${MARK}x${RESET}`);
    expect(paint("x", "ask", true)).to.equal(`${ASK}x${RESET}`);
  });
});

describe("gov-work — wrap", () => {
  it("keeps every line inside the width, indent included", () => {
    // The long lines kept coming back: the #209 warning shipped at 110 characters, and the
    // credential diagnosis at 155, because its longest part is interpolated — no care in the
    // template can bound text that arrives at runtime.
    const long = "gov sees no desktop here (no DISPLAY or WAYLAND_DISPLAY), so a browser probably cannot open — a key is the only route that works on this machine.";
    for (const l of wrap(long)) expect(l.length, l).to.be.at.most(76);
  });

  it("never cuts a word in half", () => {
    // An over-long path or URL gets its own too-long line rather than being split where it
    // cannot be copied — which is worse than overflowing.
    const url = "https://auth.openai.com/oauth/authorize?client_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const lines = wrap(`open ${url} to continue`);
    expect(lines.some((l) => l.includes(url)), "the url survives whole").to.equal(true);
  });

  it("indents every line the same, so it reads as one block", () => {
    for (const l of wrap("one two three four five six seven eight nine ten eleven twelve thirteen fourteen", 30)) {
      expect(l.startsWith("  "), l).to.equal(true);
    }
  });

  it("collapses whitespace rather than emitting empty lines", () => {
    expect(wrap("  a   b  ")).to.deep.equal(["  a b"]);
    expect(wrap("")).to.deep.equal([]);
  });
});

/**
 * YOU DO THIS NOW (PRJ-121 F233, ruled 2026-12-10; colour F239 2026-12-11): lines asking the person to act are bold
 * cyan with a cyan ▶ — the only cyan on screen — commands bold — the IBM Bob installer's style — and plain without colour.
 */
describe("act-now lines (F233)", () => {
  it("cyan ▶ and cyan text, `commands` bold, indentation kept", () => {
    expect(actLine("  Run `gov work` now", true)).to.equal("  \u001b[1;36m\u25b6 Run \u001b[1mgov work\u001b[0m\u001b[1;36m now\u001b[0m");
  });
  it("a question's trailing space stays outside the colour, so the answer follows it directly", () => {
    expect(actLine("  Personal key, or Enter to skip: ", true)).to.equal("  \u001b[1;36m\u25b6 Personal key, or Enter to skip:\u001b[0m ");
  });
  it("the key prompt still leaves room for the paste's bullets on an 80-column terminal (#218)", () => {
    const q = actLine("  Paste the BOB_API_KEY (hidden), or press Enter to skip: ", true);
    expect(visibleLength(q)).to.equal("  ▶ Paste the BOB_API_KEY (hidden), or press Enter to skip: ".length);
    expect(80 - visibleLength(q) - 12, "at least one bullet fits").to.be.greaterThan(0);
  });
  it("no colour: the words only — no marks, no codes, backticks kept as typed", () => {
    expect(actLine("  Choose [1/2] : ", false)).to.equal("  Choose [1/2] : ");
  });
  it("the reporter's act line is indented like its other lines", () => {
    expect(reporter(false).act("Say anything to begin")).to.equal("  Say anything to begin");
    expect(reporter(true).act("x")).to.equal("  \u001b[1;36m\u25b6 x\u001b[0m");
  });
});
