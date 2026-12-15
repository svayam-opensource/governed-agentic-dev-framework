// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The site's own tests — what gov's container recipe runs as `npm test` in site/. They need no git history
 * and no network: the git-reading half of the build is asserted by `build.mjs --verify` inside the image
 * build, which fails the deploy on its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCaddyfile, sitesIn, PORT } from "../caddyfile.mjs";
import { dnFor, portalOrigin, versionsDoc, majorOf, pinsOf, versionsMismatches, pagesIn, PORTAL_PATH } from "../lib.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(SITE, p), "utf8");
const SITES = [
  { env: "dev", host: "gov-dev.svayamtech.com", portal: "https://portal-dev.svayamtech.com" },
  { env: "prod", host: "gov.svayamtech.com", portal: "https://portal.svayamtech.com" },
];

/** The same exact-release pattern build.mjs enforces (semver, optional pre-release; never a dist-tag). */
const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?`;

test("each env is served ONLY on its own host, from its own build", () => {
  const cf = renderCaddyfile(SITES);
  assert.match(cf, /@dev host gov-dev\.svayamtech\.com\n\thandle @dev \{\n[\s\S]*?\t\troot \* \/srv\/dev\n/);
  assert.match(cf, /@prod host gov\.svayamtech\.com\n\thandle @prod \{\n[\s\S]*?\t\troot \* \/srv\/prod\n/);
});

test("a missing path is a 404 — never a page an adopter would pipe into a shell", () => {
  const cf = renderCaddyfile(SITES);
  assert.doesNotMatch(cf, /try_files|rewrite/);
  // index.html is named ONLY by the redirect matcher — it is never served, never a fallback.
  for (const line of cf.split("\n").filter((l) => l.includes("index.html"))) assert.match(line, /^\t\t@page path \/ \/index\.html$/);
  assert.match(cf, /\thandle \{\n\t\trespond "not found" 404\n\t\}\n\}\n$/);
});

test("an unknown host gets the 404, not some env's site", () => {
  // The catch-all is the LAST handle; every site handle is guarded by a host matcher.
  const cf = renderCaddyfile(SITES);
  const handles = cf.match(/\thandle[^\n]*\{/g);
  assert.deepEqual(handles, ["\thandle @healthz {", "\thandle @dev {", "\thandle @prod {", "\thandle {"]);
});

test("the scripts are served as text — `irm … | iex` needs a string", () => {
  assert.match(renderCaddyfile(SITES), /@scripts path \*\.sh \*\.ps1\n\t\theader @scripts Content-Type "text\/plain; charset=utf-8"/);
});

test("health is answered on gov's serve port, without a host", () => {
  const cf = renderCaddyfile(SITES);
  assert.match(cf, new RegExp(`^:${PORT} \\{`, "m"));
  assert.match(cf, /@healthz path \/healthz\n\thandle @healthz \{\n\t\trespond "ok" 200/);
  assert.match(read("Dockerfile"), new RegExp(`EXPOSE ${PORT}`));
});

test("no admin endpoint and no certificate management inside the container — the edge does TLS", () => {
  assert.match(renderCaddyfile(SITES), /^\{\n\tadmin off\n\tauto_https off\n\}/);
});

test("refuses to render a server with nothing to serve", () => {
  assert.throws(() => renderCaddyfile([]), /no site builds/);
});

test("sites are discovered from the build's CNAMEs — no second copy of the DN rule", () => {
  const dist = mkdtempSync(join(tmpdir(), "site-dist-"));
  for (const [env, host, portal] of [["prod", "gov.svayamtech.com", "https://portal.svayamtech.com"], ["dev", "gov-dev.svayamtech.com", "https://portal-dev.svayamtech.com"]]) {
    mkdirSync(join(dist, env)); writeFileSync(join(dist, env, "CNAME"), `${host}\n`); writeFileSync(join(dist, env, "PORTAL"), `${portal}\n`);
  }
  mkdirSync(join(dist, "stray"));                              // no CNAME → not a site build
  assert.deepEqual(sitesIn(dist), SITES);
});

test("the image builds EVERY env in envs.json — one image, promoted unchanged", () => {
  const df = read("Dockerfile");
  assert.match(df, /Object\.keys\(require\('\.\/site\/envs\.json'\)\.envs\)/);
  assert.match(df, /node site\/build\.mjs "\$e" --verify/);
  // The deployed commit's site/ REPLACES the clone's, from whichever context the catalog chose.
  assert.match(df, /COPY \. \/ctx/, "the whole build context is taken, whether it is the repo root or site/");
  assert.match(df, /rm -rf \/src\/site && cp -r "\$site" \/src\/site/, "the deployed commit's site/ must replace the clone's");
});

test("an exact release may be a pre-release; a dist-tag never is (ruling A1)", () => {
  const exact = new RegExp(`^${SEMVER}$`);
  for (const ok of ["1.2.3", "2.0.0-next.4", "2.0.0-rc.1"]) assert.match(ok, exact);
  for (const bad of ["next", "latest", "uat", "2.0", "v2.0.0", "2.0.0-"]) assert.doesNotMatch(bad, exact);
});

test("envs.json: prod pins refs that cannot move", () => {
  const { envs, versioned } = JSON.parse(read("envs.json"));
  // An exact release may be a pre-release (`2.0.0-next.4`, ruling A1) — it is still one immutable artifact.
  assert.match(envs.prod.ref, new RegExp(`^(gov-work-${SEMVER}|[0-9a-f]{40})$`));
  assert.match(envs.prod.pkg, new RegExp(`^@svayam-opensource/gov@${SEMVER}$`));
  for (const t of versioned ?? []) assert.match(t, new RegExp(`^gov-work-${SEMVER}$`));
});

test("every base image is fully qualified — the deploy agent's podman cannot resolve short names", () => {
  const froms = [...read("Dockerfile").matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1]);
  assert.ok(froms.length >= 2);
  for (const image of froms) assert.match(image, /^[a-z0-9.-]+\.[a-z]+\/[^\s]+$/, `${image} is not fully qualified`);
});

test("the build output never reaches the image context", () => {
  assert.match(read(".dockerignore"), /^dist$/m);
});

// ── the catalog decides the version, not this file (PRJ-121) ──────────────────────────────────────
//
// The pins in envs.json are a FALLBACK for a hand-run build. What a deployed site installs comes from
// `gov deploy`, which passes GOV_DEPS from the catalog. The bug this guards against was silent and the
// wrong way round: a gov-work fix lands on dev, the site still installs the released client, and a walk
// against it passes — on the code the fix replaced.

test("the Dockerfile accepts GOV_DEPS and passes it to every env's build", () => {
  const df = read("Dockerfile");
  assert.match(df, /^ARG GOV_DEPS=/m, "gov deploy passes --build-arg GOV_DEPS; the Dockerfile must declare it");
  assert.match(df, /GOV_DEPS="\$GOV_DEPS" node site\/build\.mjs/, "the ARG must reach build.mjs, not just exist");
});

test("an empty GOV_DEPS stays a valid build — a local docker build has no deploy behind it", () => {
  assert.match(read("Dockerfile"), /^ARG GOV_DEPS=\s*$/m, "the ARG must default to empty, not be required");
});

test("envs.json declares a registry for every non-prod env, and none for prod", () => {
  const { envs } = JSON.parse(read("envs.json"));
  assert.equal(envs.prod.registry, undefined,
    "a registry on prod would route every adopter off their own registry");
  for (const [name, e] of Object.entries(envs)) {
    if (name === "prod") continue;
    assert.match(e.registry ?? "", /^https:\/\//,
      `${name} must pin a registry — build-once-promote publishes there FIRST, so without it ${name} installs the RELEASED client`);
  }
});

test("install.sh routes the registry per-call and never writes it to the adopter's npm config", () => {
  const sh = readFileSync(join(SITE, "..", "install.sh"), "utf8");
  assert.match(sh, /^GOV_REGISTRY="\$\{GOV_REGISTRY:-\}"$/m, "build.mjs pins this exact line — its shape is load-bearing");
  assert.match(sh, /npm_args\+=\(--registry "\$GOV_REGISTRY"\)/, "an array, not an unquoted ${VAR:+…}: zsh does not word-split");
  // F251: only an UNSCOPED GOV_PKG gets the global flag; a scoped one names the registry for its scope alone, so its
  // npmjs dependencies never pass through our registry (which refuses anonymous reads outside @svayam-opensource/*).
  assert.match(sh, /\*\)\s+npm_args\+=\(--registry "\$GOV_REGISTRY"\) ;;/, "the global flag only in the unscoped case arm");
  const ps1 = readFileSync(join(SITE, "..", "install.ps1"), "utf8");
  assert.doesNotMatch(ps1, /^\s*\$npmArgs \+= @\('--registry', \$GovRegistry\)\s*$/m, "install.ps1: no unconditional global --registry");
  assert.match(ps1, /else \{ \$npmArgs \+= @\('--registry', \$GovRegistry\) \}/, "install.ps1: global flag only for an unscoped package");
  assert.doesNotMatch(sh, /npm config set registry/, "the adopter's own npm config must survive an install");
});

// ── non-prod asks for its dist-tag; the scope mapping cannot silently win (2026-09-21) ────────────

test("envs.json: non-prod asks for its own dist-tag, prod for an exact release", () => {
  // The first cut pinned `@<semver>` everywhere. On dev that named the RELEASED client (or a version the
  // dev build never published), so a dev walk tested the code the change replaced.
  const { envs } = JSON.parse(read("envs.json"));
  for (const [name, e] of Object.entries(envs)) {
    const spec = e.pkg.slice(e.pkg.lastIndexOf("@") + 1);
    if (name === "prod") assert.match(spec, new RegExp(`^${SEMVER}$`), "prod must name an exact release, never a moving tag");
    else assert.equal(spec, name, `${name} must ask for '@${name}' — gov-cicd tags each non-prod env by its own name`);
  }
});

test("install.sh passes the SCOPED registry flag, not --registry alone", () => {
  // A `@<scope>:registry` mapping in any npmrc outranks --registry for a scoped package. Developers carry
  // exactly that mapping; a fresh container does not — which is why every container test passed the bug.
  const sh = readFileSync(join(SITE, "..", "install.sh"), "utf8");
  assert.match(sh, /"--\$\{GOV_PKG%%\/\*\}:registry=\$GOV_REGISTRY"/,
    "the scope is derived from GOV_PKG, so the flag follows the package rather than hardcoding a scope");
  assert.match(sh, /case "\$GOV_PKG" in\s*\n\s*@\*\/\*\)/, "only a scoped package gets the scoped flag; a tarball path must not");
});

// THE TEST THAT WOULD HAVE CAUGHT IT. Every other check here reads source text. This one runs npm, with
// the adopter-hostile config PLANTED, and asks which registry actually answered. Needs the network, so it
// skips — loudly, naming what went unproven — rather than failing when there is none.
test("with a scope mapping to the PUBLIC registry planted, the scoped flag still reaches the private one", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const home = mkdtempSync(join(tmpdir(), "gov-scope-"));
  const npmrc = join(home, "npmrc");
  writeFileSync(npmrc, "@svayam-opensource:registry=https://registry.npmjs.org\n");
  const reg = "https://npm.svayamtech.com";
  const view = (...extra) => spawnSync("npm", ["view", "@svayam-opensource/gov", "dist-tags", "--json", ...extra],
    { encoding: "utf8", env: { ...process.env, NPM_CONFIG_USERCONFIG: npmrc }, timeout: 30000 });

  const scoped = view("--registry", reg, `--@svayam-opensource:registry=${reg}`);
  if (scoped.status !== 0) { t.skip(`no route to ${reg} — the scope-precedence fix is UNPROVEN on this run`); return; }
  const bare = view("--registry", reg);

  // The private registry carries a `dev` tag; the public one never does.
  assert.ok(JSON.parse(scoped.stdout).dev, "with the scoped flag, npm must reach the private registry (which has @dev)");
  assert.equal(JSON.parse(bare.stdout).dev, undefined,
    "--registry alone is expected to LOSE to the planted mapping — if this now passes, npm changed and the scoped flag's reason should be re-examined");
});

// ── prod is a release pair; a pre-routing ref cannot sink the image (2026-09-21) ──────────────────
//
// These read build.mjs rather than run it: the recipe runs `npm test` in a --depth 1 checkout with no
// refs, and the build's own `--verify` is what enforces both rules at image-build time. What these catch is
// the rule being REMOVED — a refactor that quietly lets GOV_DEPS move prod again.

test("prod is never derived from GOV_DEPS — the installer and client are ONE release", () => {
  const b = read("build.mjs");
  assert.match(b, /if \(name === "prod"\) return base;/,
    "GOV_DEPS must not touch prod: the catalog semver names the NEXT release, often unpublished");
  assert.match(b, /prod installs .* but its release pair says/, "--verify must refuse a prod pin that left its pair");
});

test("non-prod takes only the package name and registry from GOV_DEPS — the version is the dist-tag", () => {
  assert.match(read("build.mjs"), /pkg: `\$\{gov\.package\}@\$\{name\}`/,
    "a dev version is unknown until it publishes; `@<env>` is the name that follows it");
});

test("an env whose ref predates GOV_REGISTRY is served the released pair, never fails the image", () => {
  // One image builds every env under `set -e`. Failing here would stop a DEV deploy over UAT's ref.
  const b = read("build.mjs");
  assert.match(b, /!RE_REG\.test\(readAtRef\(env\.ref, "install\.sh"\)\.text\)/, "the check is on the REF's installer, not the working tree");
  assert.match(b, /env = \{ \.\.\.env, pkg: cfg\.envs\.prod\.pkg, registry: undefined \}/,
    "the fallback is prod's release pair from the adopter's own registry — `@uat` without a registry would die");
  assert.match(b, /console\.warn\(/, "the fallback must be ANNOUNCED — a site quietly serving the released client is the bug");
});

// ── the LOCAL sandbox (PRJ-121, 2026-09-21) ──────────────────────────────────────────────────────────
//
// `gov-cicd deploy gov-install --env local` builds a fourth site from the WORKTREE — its install.sh, and a
// client packed from its publish/actions/ts — so a change can be walked before it goes anywhere. The property
// that matters most is the negative one: that variant must never exist in an image a shared env builds.

test("the local site is built ONLY when GOV_LOCAL=1 — a shared build never contains it", () => {
  const df = read("Dockerfile");
  assert.match(df, /^ARG GOV_LOCAL=\s*$/m, "absent by default: a shared-env build must not be told it is local");
  assert.match(df, /if \[ "\$GOV_LOCAL" = 1 \]; then/, "the local build must be gated on the arg");
  assert.match(df, /node site\/build-local\.mjs/, "the local site is built by its own script, not by build.mjs");
});

test("GOV_LOCAL without the repo root refuses — never a silent skip", () => {
  assert.match(read("Dockerfile"), /\[ -n "\$root" \] \|\| \{ echo "GOV_LOCAL=1 needs build\.context: repo/);
});

test("the Dockerfile works with EITHER context, so catalog and site can change in any order", () => {
  // Two repositories cannot change in one step. A Dockerfile that assumed one context would break the next
  // dev deploy in the window between them.
  assert.match(read("Dockerfile"), /if \[ -f \/ctx\/site\/build\.mjs \]; then site=\/ctx\/site; root=\/ctx; else site=\/ctx; root=; fi/);
});

test("build.mjs never builds `local` — the rule that protects adopters has no local branch in it", () => {
  // build.mjs refuses the working tree; build-local.mjs reads nothing else. Keeping them apart is the point.
  const cfg = JSON.parse(read("envs.json"));
  assert.equal(cfg.envs.local, undefined, "`local` must not be an envs.json env — every shared build loops over those");
  // CODE only — a comment pointing a reader at the local builder is welcome; a code path into it is not.
  const code = read("build.mjs").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /build-local|GOV_LOCAL/);
});

test("the local installer asks for the SERVED client over plain http, and pins no registry", () => {
  const b = read("build-local.mjs");
  assert.match(b, /GOV_PKG="\\\$\{GOV_PKG:-http:\/\/\$\{SELF\}\/gov\.tgz\}"/, "the walk must install YOUR client, not @dev");
  assert.match(b, /must not pin a registry/, "GOV_PKG is a URL; a registry pin would be meaningless");
});

test("the local site answers ONLY to local names", () => {
  // Read from source, never imported: build-local.mjs is a CLI whose top level exits without arguments, and an
  // import would take this whole test process down with it.
  const hosts = JSON.parse(read("build-local.mjs").match(/LOCAL_HOSTS = (\[[^\]]*\])/)[1]);
  assert.deepEqual([...hosts].sort(), ["127.0.0.1", "host.docker.internal", "localhost"]);
});

test("the build context never carries node_modules, build output, tarballs or .git", () => {
  const ig = read("Dockerfile.dockerignore").split("\n").filter((l) => l && !l.startsWith("#"));
  for (const p of [".git", "**/node_modules", "**/lib", "**/dist", "**/*.tgz"]) assert.ok(ig.includes(p), `missing ${p}`);
  // Deny-only: an allow-list (`*` then `!site`) empties the build when the context IS site/.
  assert.ok(!ig.includes("*"), "an allow-list breaks the site/ context");
});

// ── the Windows installer gets the same pins as install.sh (PRJ-121, 2026-09-21) ──────────────────────
//
// install.ps1 hardcoded '@svayam-opensource/gov' and nothing pinned it, so every site's Windows installer —
// dev and uat included — installed the RELEASED client. A Windows walk of dev tested the code a change replaced.

test("install.ps1 carries the two defaults the site pins, each on ONE line in the pinnable shape", () => {
  const ps = readFileSync(join(SITE, "..", "install.ps1"), "utf8");
  assert.match(ps, /^\$GovPkgDefault\s*=\s*'@svayam-opensource\/gov'$/m, "build.mjs rewrites this exact line — its shape is load-bearing");
  assert.match(ps, /^\$GovRegistryDefault\s*=\s*''$/m, "empty by default: a released install uses the adopter's own registry");
  assert.match(ps, /if \(\$env:GOV_PKG\)\s*\{ \$env:GOV_PKG \}\s*else \{ \$GovPkgDefault \}/, "the env var still overrides, for testers");
});

test("install.ps1 passes the SCOPED registry flag, built safely", () => {
  const ps = readFileSync(join(SITE, "..", "install.ps1"), "utf8");
  // A scope mapping in any npmrc outranks --registry for a scoped package. `$($Matches[1])`, never `$scope:` —
  // PowerShell reads `$name:` as a scope-qualified variable, like `$env:X`.
  assert.match(ps, /"--\$\(\$Matches\[1\]\):registry=\$GovRegistry"/);
  assert.match(ps, /& npm @npmArgs/, "an argument array, splatted — no string the shell has to re-split");
});

test("build.mjs pins the Windows installer's package and registry, and --verify holds it both ways", () => {
  const b = read("build.mjs");
  assert.match(b, /\$GovPkgDefault      = '\$\{pkg\}'/);
  assert.match(b, /\$GovRegistryDefault = '\$\{registry\}'/);
  assert.match(b, /install\.ps1 was not pinned to \$\{env\.pkg\}/, "a missing package pin must fail the build");
  assert.match(b, /declares no registry, but install\.ps1 carries one/, "a registry leaking onto prod must fail the build");
});

test("an older ref's install.ps1 is served as it was — never a failed image", () => {
  // One image builds every env; failing on uat's or a release tag's older ps1 would sink a dev deploy.
  assert.match(read("build.mjs"), /if \(!RE_PS1_PKG\.test\(text\)\) return \{ text, legacy: true \};/);
});

// ── scripts only: the page moved to the portal (PRJ-121 intent 02 addendum, IS-E2, rulings A5 + A14) ────────
//
// gov-install serves install.sh / install.ps1, the /v/<ver>/ pairs, versions.json and (when it starts carrying
// them) the .msi files winget fetches. The install PAGE is the portal's /install now, so `/` and the old page path
// `/index.html` answer 302 to that env's portal. A script path never redirects: a redirect is how a shell gets
// handed HTML, which is the failure this site exists to prevent.

const ENVS = JSON.parse(read("envs.json"));
const blockOf = (cf, env) => cf.match(new RegExp(`\\thandle @${env} \\{\\n([\\s\\S]*?)\\n\\t\\}`))?.[1] ?? "";

test("each env's portal follows the DN rule: portal-dev, portal-uat, and bare portal on prod", () => {
  assert.equal(ENVS.portal_slug, "portal", "envs.json names the portal slug; hosts stay derived");
  assert.equal(portalOrigin(ENVS, "dev"), "https://portal-dev.svayamtech.com");
  assert.equal(portalOrigin(ENVS, "uat"), "https://portal-uat.svayamtech.com");
  assert.equal(portalOrigin(ENVS, "prod"), "https://portal.svayamtech.com");
  // The scripts host keeps its own derivation, from the same rule.
  assert.equal(dnFor(ENVS, "prod"), "gov.svayamtech.com");
  assert.equal(dnFor(ENVS, "uat"), "gov-uat.svayamtech.com");
  assert.equal(PORTAL_PATH, "/install");
});

test("`/` and `/index.html` answer 302 to THAT env's portal /install — and nothing else redirects", () => {
  const cf = renderCaddyfile([...SITES, { env: "uat", host: "gov-uat.svayamtech.com", portal: "https://portal-uat.svayamtech.com" }]);
  for (const [env, portal] of [["dev", "portal-dev"], ["uat", "portal-uat"], ["prod", "portal"]]) {
    const b = blockOf(cf, env);
    assert.match(b, /\t\t@page path \/ \/index\.html\n/, `${env}: only / and /index.html are the old page`);
    assert.match(b, new RegExp(`\\t\\tredir @page https://${portal}\\.svayamtech\\.com/install 302\\n`), `${env} → ${portal}`);
    assert.equal((b.match(/redir/g) ?? []).length, 1, `${env}: exactly one redirect, guarded by @page`);
  }
  // A 302, never a 301: the page moves again when the gov app gets its own DN (A14), and a cached 301 would not follow.
  assert.doesNotMatch(cf, /\b30[178]\b/);
});

test("no script path, /v/ path or .msi can match the redirect — scripts never redirect", () => {
  const cf = renderCaddyfile(SITES);
  const matchers = [...cf.matchAll(/@page path ([^\n]*)/g)].map((m) => m[1].split(" "));
  for (const paths of matchers) {
    assert.deepEqual(paths, ["/", "/index.html"]);
    for (const p of paths) assert.doesNotMatch(p, /\*|\.sh$|\.ps1$|\.msi$|^\/v\//, `${p} is a wildcard or a script path`);
  }
  // The .msi winget fetches is served as a file, typed, never redirected.
  assert.match(blockOf(cf, "prod"), /\t\t@msi path \*\.msi\n\t\theader @msi Content-Type "application\/x-msi"\n/);
  // No other directive can turn a request into a redirect or a different file.
  assert.doesNotMatch(cf, /\b(rewrite|try_files|uri |reverse_proxy)\b/);
});

test("versions.json is served as JSON, readable cross-origin by THAT env's portal only", () => {
  const cf = renderCaddyfile(SITES);
  for (const { env, portal } of SITES) {
    const b = blockOf(cf, env);
    assert.match(b, /\t\t@versions path \/versions\.json\n/);
    assert.match(b, /\t\theader @versions Content-Type "application\/json; charset=utf-8"\n/);
    assert.match(b, new RegExp(`\\t\\theader @versions Access-Control-Allow-Origin "${portal.replace(/\./g, "\\.")}"\\n`));
    assert.equal((b.match(/Access-Control-Allow-Origin/g) ?? []).length, 1, `${env}: one origin, on versions.json only`);
  }
  assert.doesNotMatch(cf, /Access-Control-Allow-Origin "\*"/, "never any origin");
  assert.doesNotMatch(blockOf(cf, "dev"), /portal\.svayamtech\.com"/, "dev never trusts prod's portal");
});

test("a build without its portal is refused — a redirect target is never guessed", () => {
  const dist = mkdtempSync(join(tmpdir(), "site-dist-"));
  mkdirSync(join(dist, "dev")); writeFileSync(join(dist, "dev", "CNAME"), "gov-dev.svayamtech.com\n");
  assert.throws(() => sitesIn(dist), /dev.*PORTAL/);
  writeFileSync(join(dist, "dev", "PORTAL"), "portal-dev.svayamtech.com/install\n");   // not an origin
  assert.throws(() => sitesIn(dist), /PORTAL/);
  assert.throws(() => renderCaddyfile([{ env: "dev", host: "gov-dev.svayamtech.com" }]), /portal/);
});

test("versions.json carries exactly what the scripts are pinned to (spec §7.2 shape)", () => {
  const doc = versionsDoc({
    env: "uat", host: "gov-uat.svayamtech.com", ref: "uat", pkg: "@svayam-opensource/gov@uat",
    registry: "https://npm.svayamtech.com", label: "UAT — release candidate. Not the version to adopt.",
    versions: ["1.2.3"], built: "2026-10-18T00:00:00.000Z",
  });
  assert.deepEqual(Object.keys(doc), ["env", "host", "ref", "pkg", "registry", "label", "versioned", "built"]);
  assert.deepEqual(doc.versioned, [{ version: "1.2.3", sh: "/v/1.2.3/install.sh", ps1: "/v/1.2.3/install.ps1" }]);
  // The fixture the portal's Install page (IS-E1) is built against has the same shape — it cannot drift.
  const fixture = JSON.parse(read("test/fixtures/versions.uat.json"));
  assert.deepEqual(Object.keys(fixture), Object.keys(doc));
  assert.deepEqual({ ...fixture, built: doc.built }, doc);
  // Prod declares no registry, and says so with null rather than leaving the key out.
  assert.equal(versionsDoc({ env: "prod", host: "gov.svayamtech.com", ref: "gov-work-1.2.3", pkg: "@svayam-opensource/gov@1.2.3", label: null, versions: [], built: "x" }).registry, null);
});

test("versions.json labels an older release line deprecated, and still lists it (R6 P2 item 6)", () => {
  assert.equal(majorOf("1.2.3"), 1);
  assert.equal(majorOf("2.0.0-next.4"), 2);
  const doc = versionsDoc({ env: "prod", host: "gov.svayamtech.com", ref: "gov-work-2.0.0-next.4",
    pkg: "@svayam-opensource/gov@2.0.0-next.4", label: null, versions: ["1.2.3", "2.0.0-next.4"], built: "x" });
  assert.deepEqual(doc.versioned, [
    { version: "1.2.3", sh: "/v/1.2.3/install.sh", ps1: "/v/1.2.3/install.ps1", deprecated: true },
    { version: "2.0.0-next.4", sh: "/v/2.0.0-next.4/install.sh", ps1: "/v/2.0.0-next.4/install.ps1" },
  ]);
  // One line only, or none: nothing is deprecated.
  assert.equal(versionsDoc({ env: "uat", host: "h", ref: "uat", pkg: "p", versions: ["1.2.2", "1.2.3"], built: "x" })
    .versioned.some((v) => "deprecated" in v), false);
  assert.deepEqual(versionsDoc({ env: "uat", host: "h", ref: "uat", pkg: "p", versions: [], built: "x" }).versioned, []);
  // The envs.json prod pins today: 1.2.3 is deprecated, 2.x is not, and --verify still matches each pair.
  const cfg = JSON.parse(read("envs.json"));
  const vs = cfg.versioned.map((t) => t.replace(/^gov-work-/, ""));
  const prod = versionsDoc({ env: "prod", host: "gov.svayamtech.com", ref: cfg.envs.prod.ref, pkg: cfg.envs.prod.pkg,
    label: null, versions: vs, built: "x" });
  for (const v of prod.versioned) assert.equal(v.deprecated === true, majorOf(v.version) < 2, v.version);
});

const SH = (url, pkg, reg = "") =>
  `#!/usr/bin/env bash\nGOV_INSTALL_URL="\${GOV_INSTALL_URL:-${url}}"\nGOV_PKG="\${GOV_PKG:-${pkg}}"\nGOV_REGISTRY="\${GOV_REGISTRY:-${reg}}"\n`;

test("pinsOf reads the three pins back out of a served install.sh", () => {
  assert.deepEqual(pinsOf(SH("https://gov-uat.svayamtech.com/install.sh", "@svayam-opensource/gov@uat", "https://npm.svayamtech.com")),
    { url: "https://gov-uat.svayamtech.com/install.sh", pkg: "@svayam-opensource/gov@uat", registry: "https://npm.svayamtech.com" });
  assert.equal(pinsOf(SH("u", "p")).registry, "");
});

test("--verify's versions check: versions.json must equal the served scripts' pins", () => {
  const doc = versionsDoc({ env: "uat", host: "gov-uat.svayamtech.com", ref: "uat", pkg: "@svayam-opensource/gov@uat",
    registry: "https://npm.svayamtech.com", label: "L", versions: ["1.2.3"], built: "x" });
  const sh = SH("https://gov-uat.svayamtech.com/install.sh", "@svayam-opensource/gov@uat", "https://npm.svayamtech.com");
  const v123 = SH("https://gov-uat.svayamtech.com/v/1.2.3/install.sh", "@svayam-opensource/gov@1.2.3");
  assert.deepEqual(versionsMismatches(doc, { sh, versioned: { "1.2.3": v123 } }), []);
  // Each way it can disagree is caught, by name.
  assert.match(versionsMismatches({ ...doc, pkg: "@svayam-opensource/gov@1.2.3" }, { sh, versioned: { "1.2.3": v123 } }).join(), /pkg/);
  assert.match(versionsMismatches({ ...doc, registry: null }, { sh, versioned: { "1.2.3": v123 } }).join(), /registry/);
  assert.match(versionsMismatches({ ...doc, host: "gov.svayamtech.com" }, { sh, versioned: { "1.2.3": v123 } }).join(), /host/);
  assert.match(versionsMismatches(doc, { sh, versioned: {} }).join(), /1\.2\.3/);
  assert.match(versionsMismatches(doc, { sh, versioned: { "1.2.3": SH("https://gov-uat.svayamtech.com/v/1.2.3/install.sh", "@svayam-opensource/gov@1.2.2") } }).join(), /1\.2\.3/);
});

test("--verify fails if a page is emitted: pagesIn finds any .html, .htm or .css, at any depth", () => {
  const dir = mkdtempSync(join(tmpdir(), "site-out-"));
  for (const f of ["install.sh", "install.ps1", "versions.json", "CNAME", "PORTAL", "robots.txt"]) writeFileSync(join(dir, f), "x");
  mkdirSync(join(dir, "v", "1.2.3"), { recursive: true }); writeFileSync(join(dir, "v", "1.2.3", "install.sh"), "x");
  assert.deepEqual(pagesIn(dir), []);
  writeFileSync(join(dir, "index.html"), "<html>"); writeFileSync(join(dir, "v", "style.css"), "x");
  assert.deepEqual(pagesIn(dir).sort(), ["index.html", "v/style.css"]);
});

test("build.mjs emits no page and checks the scripts-only output in --verify", () => {
  const b = read("build.mjs");
  const code = b.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /index\.html"|style\.css"|template/, "the page is the portal's now");
  assert.match(code, /writeFileSync\(join\(out, "versions\.json"\)/);
  assert.match(code, /writeFileSync\(join\(out, "PORTAL"\)/);
  assert.match(code, /pagesIn\(out\)/, "--verify must refuse any emitted page");
  assert.match(code, /versionsMismatches\(/, "--verify must hold versions.json to the scripts' pins");
  assert.match(code, /portalOrigin\(cfg, envName\)/, "the portal follows the DN rule, from one place");
});

test("the page template is retired — nothing in site/ renders HTML any more", () => {
  assert.equal(existsSync(join(SITE, "template")), false);
  assert.doesNotMatch(read("build-local.mjs").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""), /template|index\.html/);
});

test("the local build also redirects `/` — to a portal on this machine — and serves versions.json", () => {
  const b = read("build-local.mjs");
  assert.match(b, /LOCAL_PORTAL = "http:\/\/localhost:4001"/, "portal-web's serve port in the catalog");
  assert.match(b, /writeFileSync\(join\(OUT, "PORTAL"\)/);
  assert.match(b, /writeFileSync\(join\(OUT, "versions\.json"\)/);
});
