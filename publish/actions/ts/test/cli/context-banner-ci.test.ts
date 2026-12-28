// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * When the banner prints unasked. For a person at a terminal (sandbox finding, PRJ-121, 2026-10-07: it printed
 * "gov · context: NONE …" in every GitHub Actions log), and only when it has something to say (svm-prj-work#945:
 * three lines on every command, so nobody read them). The gate prints it itself when it asks `Proceed?`.
 */
import { expect } from "chai";
import { renderBanner, shouldShowBanner, type ContextInfo } from "../../src/cli/context-banner.js";

const WRONG = { anomalies: ["no organization set up on this machine yet"] };
const HEALTHY = { anomalies: [] };

describe("context banner — when it prints unasked", () => {
  it("a healthy, unchanged context prints nothing (#945)", () => {
    expect(shouldShowBanner({}, true, HEALTHY)).to.equal(false);
  });
  it("something wrong prints it, for a person at a terminal", () => {
    expect(shouldShowBanner({}, true, WRONG)).to.equal(true);
  });
  it("never in a GitHub Actions log (a step is not a terminal); in a terminal there (the pty journey)", () => {
    expect(shouldShowBanner({ GITHUB_ACTIONS: "true" }, false, WRONG)).to.equal(false);
    expect(shouldShowBanner({ GITHUB_ACTIONS: "true" }, true, WRONG)).to.equal(true);
  });
  it("not when stdout is not a terminal (piped, redirected, another CI)", () => {
    expect(shouldShowBanner({}, false, WRONG)).to.equal(false);
  });
  it("GOV_NO_BANNER turns it off even with something wrong", () => {
    expect(shouldShowBanner({ GOV_NO_BANNER: "" }, true, WRONG)).to.equal(false);
  });
});

describe("context banner — standing notices (#945)", () => {
  const INFO: ContextInfo = {
    mode: "governed", govRepo: "/w/gov_repo", orgConfigPath: "/w/gov_repo/org-config.yaml", user: "u",
    services: {}, anomalies: [], notices: ["vault not configured (vault_addr) — governed creds/deploys need it"],
  };
  it("a notice alone is not a reason to print — an org without Vault would see the banner every run", () => {
    expect(shouldShowBanner({}, true, INFO)).to.equal(false);
  });
  it("but `gov context` and the Proceed? prompt still show it, after the three lines", () => {
    expect(renderBanner(INFO).slice(3)).to.deep.equal(["  ⚠ vault not configured (vault_addr) — governed creds/deploys need it"]);
  });
  it("anomalies come before notices", () => {
    expect(renderBanner({ ...INFO, anomalies: ["org-config.yaml not found/readable"] }).slice(3).map((l) => l.slice(4, 14)))
      .to.deep.equal(["org-config", "vault not "]);
  });
});
