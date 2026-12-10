// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
//
// THE INSTALLER OFFERS THE GOV EXTENSION — IT NEVER ADDS IT UNASKED (PRJ-121 F197, Policy Owner ruling 2026-12-10).
//
// install.sh's own offer_gov_extension, cut out of the script and run in bash against a fake `code` and a fake
// `curl` that record what they were asked to do. Consent is the point: with nobody to ask (no terminal, no
// GOV_YES) nothing is added; an extension already there is left alone; and the file comes from the install site
// the script was served from, never from GitHub's raw copy.
import { expect } from "chai";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const sh = fs.readFileSync(fileURLToPath(new URL("../../../../../install.sh", import.meta.url)), "utf8");

function fn(name: string): string {
  const one = new RegExp(`^${name}\\(\\) \\{.*\\}$`, "m").exec(sh);
  if (one) return one[0];
  const many = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, "m").exec(sh);
  if (!many) throw new Error(`install.sh has no ${name}() function`);
  return many[0];
}
const lib = [/^GOV_EXT_ID=.*$/m.exec(sh)![0], ...["vscode_cli", "offer_gov_extension"].map(fn)].join("\n");

interface Run { readonly out: string; readonly log: string }

/** A fake HOME with `code` and `curl` on PATH that append their arguments to a log. */
function run(opts: { installed?: boolean; yes?: boolean; url?: string; tty?: boolean; body?: string }): Run {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "f197-"));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const log = path.join(home, "log");
  fs.writeFileSync(path.join(bin, "code"), `#!/bin/sh
echo "code $*" >> "${log}"
[ "$1" = "--list-extensions" ] && ${opts.installed ? "echo svayam-gov.governed" : "true"}
exit 0
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "curl"), `#!/bin/sh
echo "curl $*" >> "${log}"
while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { printf '%s' '${opts.body ?? "PKvsix"}' > "$2"; }; shift; done
exit 0
`, { mode: 0o755 });
  const helpers = `say() { printf '%s\\n' "$*"; }; info() { printf 'INFO %s\\n' "$*"; }; ok() { printf 'OK %s\\n' "$*"; }
skip() { printf 'SKIP %s\\n' "$*"; }; warn() { printf 'WARN %s\\n' "$*"; }; cmd() { printf '%s' "$1"; }
have_tty() { ${opts.tty ? "return 0" : "return 1"}; }`;
  const r = spawnSync("bash", ["-c", `${helpers}\n${lib}\nGOV_INSTALL_URL="${opts.url ?? "https://gov-dev.svayamtech.com/install.sh"}"\noffer_gov_extension`], {
    encoding: "utf8",
    timeout: 10_000,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...(opts.yes ? { GOV_YES: "1" } : {}) },
  });
  expect(r.error).to.equal(undefined);
  expect(r.status, r.stderr).to.equal(0);
  return { out: r.stdout, log: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}

(process.platform === "win32" ? describe.skip : describe)("install.sh offers the gov extension, with consent (PRJ-121 F197)", () => {
  it("nobody to ask (no terminal, no GOV_YES): nothing downloaded or added — it names where to get it", () => {
    const r = run({});
    expect(r.log).to.not.match(/curl|--install-extension/);
    expect(r.out).to.include("https://gov-dev.svayamtech.com/governed.vsix");
  });

  it("GOV_YES=1 (consent given up front): the site's governed.vsix is fetched and added", () => {
    const r = run({ yes: true });
    expect(r.log).to.match(/curl -fsSL https:\/\/gov-dev\.svayamtech\.com\/governed\.vsix -o /);
    expect(r.log).to.match(/code --install-extension .*governed\.vsix/);
    expect(r.out).to.include("OK gov extension added to VS Code");
  });

  it("the site answers 200 with a page, not a vsix: nothing handed to VS Code (F235)", () => {
    const r = run({ yes: true, body: "<!doctype html><html></html>" });
    expect(r.log).to.match(/curl -fsSL/);
    expect(r.log).to.not.match(/--install-extension/);
    expect(r.out).to.include("did not return the gov extension");
  });

  it("already in VS Code: left alone", () => {
    const r = run({ yes: true, installed: true });
    expect(r.log).to.not.match(/curl|--install-extension/);
    expect(r.out).to.include("SKIP gov extension for VS Code");
  });

  it("served from GitHub's raw copy (no install site beside it): no offer at all", () => {
    const r = run({ yes: true, url: "https://raw.githubusercontent.com/svayam-opensource/governed-agentic-dev-framework/main/install.sh" });
    expect(r.log).to.not.match(/curl|--install-extension/);
  });
});

describe("install.sh: the gov-extension question comes before anything is added (PRJ-121 F197)", () => {
  it("asks on the terminal, and a 'no' returns before the download and the install", () => {
    const body = fn("offer_gov_extension");
    const ask = body.indexOf("Add the gov extension");
    const no = body.indexOf("[nN]|[nN][oO])");
    const fetch = body.indexOf("curl -fsSL");
    const add = body.indexOf("--install-extension");
    expect(ask).to.be.greaterThan(-1);
    expect(no).to.be.greaterThan(ask);
    expect(fetch).to.be.greaterThan(no);
    expect(add).to.be.greaterThan(fetch);
  });

  it("is run after `gov doctor --fix`, before the hand-over to gov", () => {
    const at = (s: string) => sh.indexOf(s);
    expect(at("  offer_gov_extension || true")).to.be.greaterThan(at("  gov doctor --fix < /dev/tty || true"));
    expect(at("  offer_gov_extension || true")).to.be.lessThan(at("      gov < /dev/tty || true"));
  });
});
