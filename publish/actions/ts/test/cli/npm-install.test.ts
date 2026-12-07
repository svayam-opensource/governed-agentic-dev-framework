// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
//
// `gov npm install <@svayam/package>` (PRJ-121 F165 9d, ruling B): the licence key buys a ~15-minute registry token,
// which reaches npm only through the run's environment — the config gov hands npm names the variable, never the
// value. All network, keychain and npm access is through fakes.
import { expect } from "chai";
import { npmCommand, npmRunArgs, npmRunConfig, type NpmDeps } from "../../src/cli/npm-verb.js";
import { createKeychain, LICENCE_ACCOUNT, type OsKeychain } from "../../src/security/keychain.js";
import { REGISTRY_AUTH_ENV, registryBasicAuth } from "../../src/cli/licence-verb.js";

const KEY = "eyJhbGciOiJFZERTQSIsInR5cCI6Imdvdi1rZXkrandzIn0.eyJvcmciOjF9.c2lnbmF0dXJl";
const TOKEN = "reg-token-abcdefgh";

function keychain(): OsKeychain {
  const store = new Map<string, string>();
  return createKeychain({
    platform: "linux", env: {},
    run: (_c, args, input) => {
      const a = args[args.indexOf("account") + 1]!;
      if (args[0] === "store") { store.set(a, input!); return { status: 0, stdout: "", stderr: "", notFound: false }; }
      if (args[0] === "lookup") { const v = store.get(a); return { status: v ? 0 : 1, stdout: v ?? "", stderr: "", notFound: false }; }
      store.delete(a); return { status: 0, stdout: "", stderr: "", notFound: false };
    },
  });
}

type Run = { args: readonly string[]; config: string; env: Readonly<Record<string, string>> };
async function deps(over: Partial<NpmDeps> = {}, withKey = true): Promise<NpmDeps & { runs: Run[]; asked: string[] }> {
  const kc = keychain();
  if (withKey) await kc.set(LICENCE_ACCOUNT, KEY);
  const runs: Run[] = [];
  const asked: string[] = [];
  return {
    keychain: kc,
    registryToken: (k) => { asked.push(k); return Promise.resolve({ ok: true, token: TOKEN }); },
    readUserConfig: () => "registry=https://npm.svayamtech.com/\n//npm.svayamtech.com/:_authToken=SSO-SESSION-TOKEN\n@svayam:registry=https://old.example/\nstrict-ssl=true\n",
    runNpm: (args, config, env) => { runs.push({ args, config, env }); return { status: 0, stderr: "" }; },
    runs, asked,
    ...over,
  };
}

describe("gov npm install", () => {
  it("exchanges the licence key for a token and installs with it — the token only in the run's environment", async () => {
    const d = await deps();
    const r = await npmCommand(["install", "@svayam/gov-cicd"], { global: true }, d);
    expect(r.code, r.lines.join("\n")).to.equal(0);
    expect(d.asked).to.deep.equal([KEY]);
    expect(d.runs).to.have.length(1);
    const run = d.runs[0]!;
    expect(run.args).to.deep.equal(npmRunArgs("@svayam/gov-cicd", true));
    expect(run.args).to.include("--global");
    expect(run.env).to.deep.equal({ [REGISTRY_AUTH_ENV]: registryBasicAuth(TOKEN) });
    expect(run.config).to.not.include(TOKEN);
    expect(run.config).to.not.include(registryBasicAuth(TOKEN));
    expect(run.config).to.include(`//npm.svayamtech.com/:_auth=\${${REGISTRY_AUTH_ENV}}`);
    expect(r.lines.join("\n")).to.not.include(TOKEN);
  });

  it("the run's config keeps the person's own settings but drops their npm.svayamtech.com credential", () => {
    const c = npmRunConfig("strict-ssl=true\n//npm.svayamtech.com/:_authToken=SSO-SESSION-TOKEN\n//npm.svayamtech.com/:_auth=old\n@svayam:registry=https://old.example/\n");
    expect(c).to.include("strict-ssl=true");
    expect(c).to.not.include("SSO-SESSION-TOKEN");
    expect(c).to.not.include("_auth=old");
    expect(c).to.not.include("old.example");
    expect(c).to.include("@svayam:registry=https://npm.svayamtech.com/");
    expect(c).to.match(/\/\/npm\.svayamtech\.com\/:_authToken=\n/);
    expect(npmRunConfig(null)).to.match(/^@svayam:registry=/);
  });

  it("--global before the package still installs that package", async () => {
    const d = await deps();
    const r = await npmCommand(["install"], { global: "@svayam/gov-cicd@1.10.1" }, d);
    expect(r.code, r.lines.join("\n")).to.equal(0);
    expect(d.runs[0]!.args).to.deep.equal(npmRunArgs("@svayam/gov-cicd@1.10.1", true));
  });

  it("refuses anything but an @svayam package, and sends gov-check to `gov licence install`, before reading the key", async () => {
    for (const [pos, re] of [
      [["install", "lodash"], /not a Svayam package/],
      [["install", "@svayam/gov-cicd;rm -rf /"], /not a Svayam package/],
      [["install", "@svayam/gov-check"], /gov licence install/],
      [["install", "@svayam/gov-check@^2.0.0"], /gov licence install/],
      [["login"], /usage/],
      [["install"], /usage/],
    ] as const) {
      const d = await deps();
      const r = await npmCommand(pos, {}, d);
      expect(r.code, pos.join(" ")).to.equal(2);
      expect(r.lines.join("\n")).to.match(re);
      expect(d.asked, "the key is not used").to.deep.equal([]);
      expect(d.runs).to.deep.equal([]);
    }
  });

  it("no personal key → 1, says `gov licence login`, runs nothing", async () => {
    const d = await deps({}, false);
    const r = await npmCommand(["install", "@svayam/gov-cicd"], {}, d);
    expect(r.code).to.equal(1);
    expect(r.lines.join("\n")).to.match(/gov licence login/);
    expect(d.runs).to.deep.equal([]);
  });

  it("the licence service refuses → 1, reason shown with the key scrubbed, npm not run", async () => {
    const d = await deps({ registryToken: () => Promise.resolve({ ok: false, reason: `HTTP 403: no deploy entitlement for ${KEY}` }) });
    const r = await npmCommand(["install", "@svayam/gov-cicd"], {}, d);
    expect(r.code).to.equal(1);
    const out = r.lines.join("\n");
    expect(out).to.match(/no deploy entitlement/);
    expect(out).to.not.include(KEY);
    expect(d.runs).to.deep.equal([]);
  });

  it("npm fails → 1; npm's text is scrubbed of key, token and credential; a 403 points at the entitlements", async () => {
    const auth = registryBasicAuth(TOKEN);
    const d = await deps({ runNpm: () => ({ status: 1, stderr: `npm error code E403\nnpm error 403 Forbidden ${TOKEN} ${auth} ${KEY}\n` }) });
    const r = await npmCommand(["install", "@svayam/gov-infra"], {}, d);
    expect(r.code).to.equal(1);
    const out = r.lines.join("\n");
    for (const s of [TOKEN, auth, KEY]) expect(out).to.not.include(s);
    expect(out).to.match(/entitlements/);
  });
});
