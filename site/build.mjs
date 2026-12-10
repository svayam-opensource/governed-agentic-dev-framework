#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Build the install site for one environment (#231).
 *
 *   node site/build.mjs prod --verify        → site/dist/prod/
 *   node site/build.mjs dev                  → site/dist/dev/
 *
 * ── SCRIPTS ONLY (PRJ-121 intent 02 addendum, IS-E2, rulings A5 + A14, 2026-10-18) ─────────────────
 *
 * This host no longer serves a page. The install page is the portal's `/install`; `/` here answers 302 to it
 * (caddyfile.mjs). What a build writes: install.sh, install.ps1, the /v/<ver>/ pairs, `versions.json` (what the
 * portal's page reads — so the page and the scripts can never disagree), CNAME, PORTAL (the portal origin `/`
 * redirects to, derived by the DN rule like CNAME) and robots.txt. `--verify` refuses any emitted page.
 *
 * ── THE INSTALLER COMES FROM THE PINNED REF ──────────────────────────────────────────────────────
 *
 * Read with `git show <ref>:install.sh`, never from the working tree. Its bytes are the release's bytes no
 * matter what is checked out, and `--verify` asserts the served script differs from the ref's script by
 * EXACTLY the pinned lines — a claim about the artefact rather than a claim about the build. The site's own
 * files (envs.json, this script) come from the working tree, the commit being deployed.
 *
 * ── WHAT THIS EXISTS TO PREVENT ──────────────────────────────────────────────────────────────────
 *
 * The adopter-facing command fetches /install.sh and runs it, so the worst outcome is a host answering
 * with HTML — a redirect notice, a 404, a framework's client-side router — handed to a shell. Silent
 * and baffling. Hence: plain files, no fallback, a redirect on `/` alone, and an assertion that the first
 * bytes are a shebang.
 *
 * ── WHAT IS DERIVED, NOT DECLARED ────────────────────────────────────────────────────────────────
 *
 * The hostname, and the portal's. gov derives a unit's DN per environment from its slug (prod bare, else
 * `-<env>`), so this script applies the same rule (lib.mjs `dnFor`) to `app_domain` and to `portal_slug`
 * rather than reading a list of hosts that could drift from it. See
 * svm-prj-work:knowledge/deployment/specs/public-dn-convention.md.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { dnFor, portalOrigin, versionsDoc, versionsMismatches, pagesIn, ORIGIN } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..");

/**
 * Fail, and leave NO partial output behind.
 *
 * The first version of this wrote the page, then failed pinning the installer, and left a `dist/`
 * containing an index.html and no install.sh — a directory that deploys cleanly and serves a page
 * whose install command 404s. (There is no page now; a versions.json naming scripts that are not there
 * is the same trap.) Which is the same defect class this whole file is about: a partial
 * result that looks finished. So the output directory is removed on every failure path.
 */
let OUT_DIR = null;
function die(msg) {
  if (OUT_DIR) {
    rmSync(OUT_DIR, { recursive: true, force: true });
    console.error(`\n  removed the partial output at ${OUT_DIR}`);
  }
  console.error(`\nbuild FAILED: ${msg}`);
  process.exit(1);
}

const cfg = JSON.parse(readFileSync(join(HERE, "envs.json"), "utf8"));
const args = process.argv.slice(2);
const envName = args.find((a) => !a.startsWith("--"));
const verify = args.includes("--verify");
if (!envName || !cfg.envs[envName]) {
  console.error(`usage: node site/build.mjs <${Object.keys(cfg.envs).join("|")}> [--verify]`);
  process.exit(2);
}
/**
 * WHAT THE CATALOG DECIDES, AND WHAT IT DOES NOT (PRJ-121, corrected 2026-09-21).
 *
 * `gov deploy` passes GOV_DEPS — what this unit's declared `deps:` resolve to: [{unit, package, semver,
 * registries}]. For uat and dev it supplies the package NAME and the env's REGISTRY. It does NOT supply a
 * version: non-prod asks for its own dist-tag, and PROD IS NEVER DERIVED — it is a release pair in envs.json.
 * (A first cut took `<package>@<semver>` from here for every env; that pinned dev at the released client and
 * paired a 1.2.3 installer with a 1.2.4 client on prod. Both reasons are in the comment below.)
 *
 * WHY envs.json STILL CARRIES PINS. A plain `docker build`, or a contributor running build.mjs to look at
 * the page, has no deploy behind it, and a LOCAL build receives no GOV_DEPS at all. Falling back keeps those
 * working, and for non-prod the fallback is exactly what GOV_DEPS would have said.
 *
 * `local` IS NOT BUILT HERE. It reads the working tree, which this file refuses on principle; see
 * build-local.mjs.
 */
/**
 * WHAT A SITE ASKS npm FOR: an exact version on prod, the env's DIST-TAG everywhere else (2026-09-21).
 *
 * The first cut pinned `<package>@<semver>` for every env, and it was wrong for dev in both directions.
 * gov-cicd's release model (versioning-and-release-lines.md) publishes, per env:
 *
 *   dev   `<semver>-dev.g<sha7>`, content-addressed, on dist-tag `dev`
 *   uat   the clean `<semver>`, on dist-tag `uat`
 *   prod  a dist-tag move onto that clean version: `latest`
 *
 * So `<package>@<semver>` on dev either named the RELEASED version (semver not yet bumped — the site
 * installs the code a dev change replaced, which is the bug this whole change exists to remove) or a
 * version that does not exist yet (bumped — `No matching version found`). The dev build's version is only
 * known once it is published, and the dist-tag is the name that follows it.
 *
 * The tag names are `distTagFor(env)` in gov-cicd — `prod → latest`, every other env its own name — and a
 * site that disagreed would ask for a tag nobody set.
 *
 * PROD IS NEVER DERIVED — it is a RELEASE PAIR (corrected 2026-09-21). The first cut let GOV_DEPS set prod's
 * `pkg` from the catalog `semver`, and running the real build showed what that meant:
 *
 *     script from gov-work-1.2.3 · installs @svayam-opensource/gov@1.2.4
 *
 * A 1.2.3 installer installing a 1.2.4 client. The catalog `semver` is the NEXT release — between a bump and
 * its cut it names a version the public registry does not have — so the next promotion of this image would
 * have pinned prod at something that may not exist. And it broke the rule this site was built on (decision
 * 2026-09-17): the installer and the client it installs are ONE gov release. So prod's `ref` and `pkg` stay
 * in envs.json and move together, after a release, as that file's own comment instructs. An install site
 * that said `latest` instead would serve whatever moves the tag next — the moving pin #231 exists to remove.
 */
function envWithDepPins(base, name) {
  if (name === "prod") return base;   // a release pair — see above; nothing here may move it
  const raw = (process.env.GOV_DEPS ?? "").trim();
  if (!raw) return base;
  let pins;
  try {
    pins = JSON.parse(raw);
  } catch (e) {
    die(`GOV_DEPS is not valid JSON (${e.message}).\n  gov deploy passes it; a hand-run build should leave it unset rather than guess at it.`);
  }
  const gov = (Array.isArray(pins) ? pins : []).find((p) => p?.unit === "gov-work");
  if (!gov) return base;
  if (!gov.package) {
    die(`GOV_DEPS names gov-work but without a package (got ${JSON.stringify(gov)}).\n  The catalog entry for gov-work is incomplete — fix it there, not here.`);
  }
  // Only the package NAME and the env's REGISTRY come from the catalog. The version is the dist-tag, so the
  // catalog `semver` is deliberately unused here — the dev build's version is not known until it publishes.
  const registry = gov.registries?.[name];
  return { ...base, pkg: `${gov.package}@${name}`, ...(registry ? { registry } : { registry: undefined }) };
}
let env = envWithDepPins(cfg.envs[envName], envName);

/** The DN gov would derive: prod is bare, every other env carries `-<env>`. The portal by the same rule. */
const host = dnFor(cfg, envName);
const portal = portalOrigin(cfg, envName);
const out = join(HERE, "dist", envName);

/**
 * A file as it exists at a REF, not as it exists on disk.
 *
 * Tries the ref as given, then `origin/<ref>` — a CI checkout usually has the remote ref but not a
 * local branch of the same name, and failing on that would make every deploy need a bespoke fetch.
 * A missing ref is fatal: serving the working tree's installer while claiming to serve a tag is
 * precisely the dishonesty this function was added to remove.
 */
function readAtRef(ref, relPath) {
  for (const candidate of [ref, `origin/${ref}`]) {
    const r = spawnSync("git", ["-C", REPO_ROOT, "show", `${candidate}:${relPath}`], { encoding: "utf8" });
    if (r.status === 0) return { text: r.stdout, resolved: candidate };
  }
  die(
    `cannot read ${relPath} at ref '${ref}' (nor origin/${ref}).\n` +
    `  The site must serve the installer from the pinned ref, not from the working tree.\n` +
    `  Either cut that ref, or correct 'ref' for this environment in site/envs.json.`,
  );
}

/** Replace exactly one occurrence, or fail. A pin that did not apply must never reach a host. */
function pin(text, pattern, replacement, what, hint) {
  const hits = text.match(pattern);
  if (!hits) {
    die(
      `could not pin ${what} — no line matched ${pattern}.\n` +
      (hint ? `  ${hint}\n` : "") +
      `  Either the installer changed shape, or the pinned ref predates this pin. Fix whichever is\n` +
      `  actually true — never ship an unpinned site.`,
    );
  }
  if (hits.length > 1) die(`could not pin ${what} — ${hits.length} lines matched ${pattern}, so the intended one is ambiguous.`);
  return text.replace(pattern, replacement);
}

/**
 * A RELEASE IS gov's TAG, `gov-work-<semver>` — cut by `gov promote gov-work --to prod` at the commit the
 * published artifact was built from (Svayamtech/910-GOV-CICD#274). There is no other release mechanism
 * (framework decision 2026-09-17: one path, gov), so a `v*` tag names nothing and is refused.
 */
// A PRE-RELEASE IS AN EXACT RELEASE TOO (PRJ-121, Policy Owner ruling A1, 2026-11-14): `2.0.0-next.4` names one
// immutable artifact, exactly like `1.2.3`. What must never be pinned is a dist-tag (`next`, `latest`) — a name
// that moves. A semver always begins with digits, so a bare tag still fails this.
const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?`;
const RELEASE_TAG = new RegExp(`^gov-work-(${SEMVER})$`);
function releaseVersion(tag) {
  const m = RELEASE_TAG.exec(tag);
  if (!m) die(`'${tag}' in versioned is not a gov release tag (gov-work-<semver>). Releases are cut by gov promote, never by hand.`);
  return m[1];
}

const RE_URL = /^GOV_INSTALL_URL="\$\{GOV_INSTALL_URL:-[^"]*"$/m;
const RE_PKG = /^GOV_PKG="\$\{GOV_PKG:-[^"]*"$/m;
const RE_REG = /^GOV_REGISTRY="\$\{GOV_REGISTRY:-[^"]*"$/m;

/**
 * AN ENV WHOSE INSTALLER CANNOT ROUTE A REGISTRY IS SERVED THE RELEASED PAIR — AND SAYS SO (2026-09-21).
 *
 * The image builds EVERY env in one `set -e` loop. So an env whose ref predates GOV_REGISTRY does not fail
 * alone: it fails the whole image, and a deploy to DEV — where the ref does carry the line — dies because
 * of UAT's ref. Measured the day this landed: `dev` had the line, `uat` did not, and nothing could deploy.
 *
 * Failing is wrong because it couples every env to the slowest one. Pinning the registry anyway is
 * impossible: there is no line to pin. And pinning `@uat` WITHOUT a registry is worse than either — the old
 * installer would ask the adopter's default registry, which has no `uat` tag, and die with "No matching
 * version found".
 *
 * So such an env gets exactly what an installer of its vintage can install: the released pair, from the
 * adopter's own registry — prod's `pkg`. That is not a regression; it is what the env served before routing
 * existed. It is announced on every build, because an env quietly serving the released client while
 * labelled `uat` is the failure this change set out to remove, and the notice is what stops it being quiet.
 * It resolves itself: once install.sh reaches this env's ref, the next build routes it.
 */
let legacyRouting = false;
if (envName !== "prod" && env.registry && !RE_REG.test(readAtRef(env.ref, "install.sh").text)) {
  legacyRouting = true;
  console.warn(
    `\n  NOTE ${envName}: its ref ('${env.ref}') predates GOV_REGISTRY, so this site CANNOT route to ${env.registry}.\n` +
    `  Serving the released pair instead — ${cfg.envs.prod.pkg}, from the adopter's own registry — which is what\n` +
    `  ${envName} served before registry routing existed. A walk here tests the RELEASED client, not ${envName}'s.\n` +
    `  It routes itself once install.sh reaches '${env.ref}'.\n`,
  );
  env = { ...env, pkg: cfg.envs.prod.pkg, registry: undefined };
}

/** The installer as served: the ref's bytes, with exactly the pins applied.
 *
 * GOV_REGISTRY IS PINNED ONLY WHEN THE ENV DECLARES ONE, and prod never does. Build-once-promote
 * publishes a new version to the DEV registry first and moves it to the public one on promotion,
 * so a non-prod site must install from its own registry or it serves the RELEASED client — the
 * code a dev change just replaced. Leaving prod unpinned keeps the adopter's own default registry,
 * which is the only correct answer for a released install.
 */
function installerFor(ref, pkg, urlPath, hostName, registry) {
  const { text, resolved } = readAtRef(ref, "install.sh");
  let sh = pin(text, RE_URL, `GOV_INSTALL_URL="\${GOV_INSTALL_URL:-https://${hostName}${urlPath}}"`, "GOV_INSTALL_URL");
  sh = pin(sh, RE_PKG, `GOV_PKG="\${GOV_PKG:-${pkg}}"`, "GOV_PKG");
  if (registry) {
    sh = pin(sh, RE_REG, `GOV_REGISTRY="\${GOV_REGISTRY:-${registry}}"`, "GOV_REGISTRY",
      `GOV_REGISTRY reached install.sh later than this environment's ref ('${ref}'). The ref must carry\n` +
      `  the line before a site that pins it can build — land install.sh on '${ref}' first, or drop\n` +
      `  'registry' for this environment until it has.`);
  }
  return { sh, source: text, resolved };
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
OUT_DIR = out;   // from here on, any failure takes the directory with it

// ── the current pair, at the root ────────────────────────────────────────────────────────────────
const current = installerFor(env.ref, env.pkg, "/install.sh", host, env.registry);
writeFileSync(join(out, "install.sh"), current.sh);

/**
 * THE WINDOWS INSTALLER GETS THE SAME PINS AS install.sh (PRJ-121, 2026-09-21).
 *
 * It used to get only its self-reference. install.ps1 hardcoded '@svayam-opensource/gov' and nothing pinned
 * it, so gov-dev's and gov-uat's Windows installers installed the RELEASED client from the public registry —
 * a Windows walk of dev tested the code a change had just replaced, the same failure install.sh had before
 * #259. Now `$GovPkgDefault` gets the env's pkg and, where the env routes one, `$GovRegistryDefault` its
 * registry.
 *
 * A REF WHOSE install.ps1 PREDATES THOSE LINES is served as it always was, and announced — the same
 * reasoning as install.sh's legacy routing: failing would sink the whole image over one env's older ref.
 */
const RE_PS1_PKG = /^\$GovPkgDefault\s*=\s*'[^']*'$/m;
const RE_PS1_REG = /^\$GovRegistryDefault\s*=\s*'[^']*'$/m;
function ps1For(ref, pkg, registry, selfPin) {
  let text = readAtRef(ref, "install.ps1").text;
  if (selfPin) text = pin(text, /^#\s+irm https:\/\/\S+install\.ps1 \| iex$/m, selfPin, "the install.ps1 self-reference");
  if (!RE_PS1_PKG.test(text)) return { text, legacy: true };
  text = pin(text, RE_PS1_PKG, `$GovPkgDefault      = '${pkg}'`, "install.ps1 $GovPkgDefault");
  if (registry) text = pin(text, RE_PS1_REG, `$GovRegistryDefault = '${registry}'`, "install.ps1 $GovRegistryDefault");
  return { text, legacy: false };
}
const ps1 = ps1For(env.ref, env.pkg, env.registry, `#   irm https://${host}/install.ps1 | iex`);
if (ps1.legacy) {
  console.warn(`\n  NOTE ${envName}: install.ps1 at '${env.ref}' predates the package pin, so the Windows installer here installs\n` +
    `  the RELEASED client from the adopter's own registry, as it always has. ` +
    (RELEASE_TAG.test(env.ref) ? `A release tag never moves: the NEXT release carries the pin.\n` : `It is pinned once install.ps1 reaches '${env.ref}'.\n`));
}
writeFileSync(join(out, "install.ps1"), ps1.text);

// ── THE UPGRADE SCRIPTS (PRJ-121 F55, Policy Owner ruling A, 2026-11-12) ────────────────────────────────────────
//
// upgrade.sh / upgrade.ps1 bring a machine's gov AND the org's governance repository to this site's release: they run
// this site's OWN install.sh / install.ps1 (already pinned above to this env's package) and then `gov upgrade --pr`.
// So they need only one pin: this site's address. A ref that predates them (older release tags) simply serves none —
// announced, never a failure: the image builds every env, and one env's older ref must not sink it.
const RE_UP_SH = /^GOV_SITE_URL="\$\{GOV_SITE_URL:-[^"]*\}"$/m;
const RE_UP_PS1 = /^\$SiteUrl = if \(\$env:GOV_SITE_URL\) \{ \$env:GOV_SITE_URL\.TrimEnd\('\/'\) \} else \{ '[^']*' \}$/m;
function readAtRefIfPresent(ref, relPath) {
  for (const candidate of [ref, `origin/${ref}`]) {
    const r = spawnSync("git", ["-C", REPO_ROOT, "show", `${candidate}:${relPath}`], { encoding: "utf8" });
    if (r.status === 0) return r.stdout;
  }
  return null;
}
const upSh = readAtRefIfPresent(env.ref, "upgrade.sh");
const upPs1 = readAtRefIfPresent(env.ref, "upgrade.ps1");
if (upSh !== null) writeFileSync(join(out, "upgrade.sh"), pin(upSh, RE_UP_SH, `GOV_SITE_URL="\${GOV_SITE_URL:-https://${host}}"`, "upgrade.sh GOV_SITE_URL"));
if (upPs1 !== null) {
  let t = pin(upPs1, RE_UP_PS1, `$SiteUrl = if ($env:GOV_SITE_URL) { $env:GOV_SITE_URL.TrimEnd('/') } else { 'https://${host}' }`, "upgrade.ps1 $SiteUrl");
  t = pin(t, /^#\s+irm https:\/\/\S+upgrade\.ps1 \| iex$/m, `#   irm https://${host}/upgrade.ps1 | iex`, "the upgrade.ps1 self-reference");
  writeFileSync(join(out, "upgrade.ps1"), t);
}
if (upSh === null || upPs1 === null) {
  console.warn(`\n  NOTE ${envName}: '${env.ref}' carries no ${upSh === null ? "upgrade.sh" : ""}${upSh === null && upPs1 === null ? " / " : ""}${upPs1 === null ? "upgrade.ps1" : ""} — this site serves none until it does.\n`);
}

// ── THE GOV EXTENSION FOR VS CODE (PRJ-121 F197, Policy Owner ruling 2026-12-10) ─────────────────────────────────
//
// install.sh OFFERS the gov extension when VS Code is on the machine, and until it is on the Marketplace / Open VSX
// it comes from here: `governed.vsix`, packed from THIS env's ref — the same commit as the installer beside it, so a
// site never pairs an installer with an extension it was not tested with. Only the image build packs it (`--vsix`:
// it runs `npm ci` + `vsce`, which a page check or a unit test must not need). A ref without the extension serves
// none — install.sh then says "not on this install site yet" and adds nothing; never a failure, as with upgrade.sh.
if (args.includes("--vsix")) {
  const VSIX_DIR = "publish/ide/vscode";
  if (readAtRefIfPresent(env.ref, `${VSIX_DIR}/package.json`) === null) {
    console.warn(`\n  NOTE ${envName}: '${env.ref}' carries no ${VSIX_DIR} — this site serves no governed.vsix until it does.\n`);
  } else {
    const work = join(HERE, ".vsix-build", envName);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    // The candidate that HAS the extension, in readAtRef's order (a stale local branch must not win over origin's).
    const resolved = [env.ref, `origin/${env.ref}`].find((c) => spawnSync("git", ["-C", REPO_ROOT, "cat-file", "-e", `${c}:${VSIX_DIR}/package.json`]).status === 0);
    const sh = (cmd, a, cwd) => {
      const r = spawnSync(cmd, a, { cwd, stdio: ["ignore", "inherit", "inherit"] });
      if (r.status !== 0) die(`governed.vsix for ${envName}: '${cmd} ${a.join(" ")}' failed (exit ${r.status}).`);
    };
    // `git archive | tar`: the ref's bytes, as with install.sh — never the working tree.
    const arc = spawnSync("git", ["-C", REPO_ROOT, "archive", "--format=tar", resolved, VSIX_DIR], { maxBuffer: 256 * 1024 * 1024 });
    if (arc.status !== 0) die(`governed.vsix for ${envName}: cannot archive ${VSIX_DIR} at '${resolved}'.`);
    const untar = spawnSync("tar", ["-x", "-C", work], { input: arc.stdout });
    if (untar.status !== 0) die(`governed.vsix for ${envName}: cannot unpack ${VSIX_DIR}.`);
    const ext = join(work, VSIX_DIR);
    sh("npm", ["ci", "--no-audit", "--no-fund", "--loglevel=error"], ext);
    sh("npm", ["run", "package", "--silent"], ext);
    writeFileSync(join(out, "governed.vsix"), readFileSync(join(ext, "governed.vsix")));
    rmSync(work, { recursive: true, force: true });
    console.log(`  ${envName}: governed.vsix packed from '${resolved}'`);
  }
}

// ── VERSIONED PAIRS (#231, Q6) ──────────────────────────────────────────────────────────────────
//
// "Install a previous version of the framework" means the script and client that were TESTED
// TOGETHER, not a new script with an old client — which install.sh does not support honestly: it
// calls `gov doctor --fix` behind `|| true`, so an older client silently skips steps rather than
// saying it cannot do them. So each versioned path serves that release's OWN script pinned to that
// release's OWN client. nvm's `/v<version>/install.sh` is the precedent.
const versionedBuilt = [];
for (const v of cfg.versioned ?? []) {
  const bare = releaseVersion(v);
  const dir = join(out, "v", bare);
  mkdirSync(dir, { recursive: true });
  const built = installerFor(v, `@svayam-opensource/gov@${bare}`, `/v/${bare}/install.sh`, host);
  writeFileSync(join(dir, "install.sh"), built.sh);
  // The same release's own client — pinned where that release's install.ps1 can be (it was served raw before).
  writeFileSync(join(dir, "install.ps1"), ps1For(v, `@svayam-opensource/gov@${bare}`, undefined, null).text);
  versionedBuilt.push({ v, resolved: built.resolved });
}

// ── what the portal's Install page reads (spec §7.2) — from the SAME values pinned into the scripts ──
const versions = versionsDoc({
  env: envName, host, ref: env.ref, pkg: env.pkg, registry: env.registry, label: env.label,
  versions: (cfg.versioned ?? []).map(releaseVersion), built: new Date().toISOString(),
});
writeFileSync(join(out, "versions.json"), JSON.stringify(versions, null, 2) + "\n");

writeFileSync(join(out, "CNAME"), `${host}\n`);
// Where `/` redirects (caddyfile.mjs reads it, as it reads CNAME) — so the DN rule lives only here.
writeFileSync(join(out, "PORTAL"), `${portal}\n`);
// No Sitemap: `/` is a redirect now, not a page.
writeFileSync(join(out, "robots.txt"), env.robots.startsWith("noindex") ? "User-agent: *\nDisallow: /\n" : "User-agent: *\nAllow: /\n");

console.log(`built ${envName} → site/dist/${envName}`);
console.log(`  host ${host} (derived) · script from ${current.resolved} · installs ${env.pkg} · / → ${portal}/install`);
for (const b of versionedBuilt) console.log(`  versioned /v/${releaseVersion(b.v)}/install.sh ← ${b.resolved}`);

// ── --verify ────────────────────────────────────────────────────────────────────────────────────
if (verify) {
  const fail = [];
  const shOut = readFileSync(join(out, "install.sh"), "utf8");
  const psOut = readFileSync(join(out, "install.ps1"), "utf8");

  // THE ONE THAT MATTERS: a shell must receive a script, never a web page.
  if (!shOut.startsWith("#!")) fail.push("install.sh does not begin with a shebang");
  for (const [name, body] of [["install.sh", shOut], ["install.ps1", psOut]]) {
    if (/^\s*<(!doctype|html)/i.test(body)) fail.push(`${name} looks like HTML`);
  }

  // THE STRONG CLAIM: the served installer is the REF's installer, differing by exactly the two
  // pinned lines. This is what makes the pin a property of the artefact rather than of the build.
  const a = current.source.split("\n");
  const b = shOut.split("\n");
  if (a.length !== b.length) {
    fail.push(`served install.sh has ${b.length} lines, the ref's has ${a.length} — it is not the ref's script`);
  } else {
    // THE PIN COUNT IS DERIVED, NEVER A CONSTANT. It is 2 for prod (url + pkg) and 3 wherever the
    // env declares a registry. Hardcoding it was right while there were only two pins and would now
    // fail every non-prod build — and, worse, a stale constant would let a FOURTH pin through
    // unnoticed. The point of this assertion is that the served script differs from the ref's bytes
    // in exactly the ways we intended and no other.
    const expected = [RE_URL, RE_PKG, ...(env.registry ? [RE_REG] : [])];
    const differing = a.map((l, i) => (l === b[i] ? null : i)).filter((i) => i !== null);
    if (differing.length !== expected.length) {
      fail.push(`served install.sh differs from ${env.ref} on ${differing.length} line(s); exactly ${expected.length} (the pins) are expected`);
    } else if (!differing.every((i) => expected.some((re) => re.test(a[i])))) {
      fail.push(`served install.sh differs from ${env.ref} on a line that is NOT one of the ${expected.length} pins (lines ${differing.map((i) => i + 1).join(", ")})`);
    }
  }

  // THE CLIENT SPEC, BOTH WAYS ROUND. Prod names an exact release; every other env names its own
  // dist-tag. A version on dev is the bug that shipped in the first cut of this change — it asks for
  // the released client, or for a version the dev build never published.
  const spec = env.pkg.slice(env.pkg.lastIndexOf("@") + 1);
  // PROD SERVES ITS RELEASE PAIR, EXACTLY. Nothing derived may move it — not GOV_DEPS, not the catalog
  // `semver`, which names the NEXT release and so is often a version the public registry lacks.
  if (envName === "prod" && env.pkg !== cfg.envs.prod.pkg) {
    fail.push(`prod installs '${env.pkg}' but its release pair says '${cfg.envs.prod.pkg}' — the installer and the client must be ONE release`);
  }
  if (envName === "prod" || legacyRouting) {
    // prod, and an env whose installer predates routing, name the exact released version.
    if (!new RegExp(`^${SEMVER}$`).test(spec)) fail.push(`${envName} installs '${env.pkg}' — it must name an exact release, never a tag that moves`);
    if (legacyRouting && env.pkg !== cfg.envs.prod.pkg) fail.push(`${envName} predates routing but does not serve prod's released pair (${cfg.envs.prod.pkg})`);
  } else if (spec !== envName) {
    fail.push(`${envName} installs '${env.pkg}' — a non-prod site must ask for its own dist-tag ('@${envName}'), or it serves the released client`);
  }

  // THE REGISTRY PIN, BOTH WAYS ROUND. A missing pin on dev is the bug this whole change exists to
  // remove — the site would install the released client and a walk would pass on the wrong binary.
  // A pin PRESENT on prod is worse: every adopter would be routed at our private registry.
  if (env.registry) {
    if (!shOut.includes(`GOV_REGISTRY="\${GOV_REGISTRY:-${env.registry}}"`)) {
      fail.push(`install.sh was not pinned to the ${envName} registry ${env.registry}`);
    }
  } else if (/^GOV_REGISTRY="\$\{GOV_REGISTRY:-.+\}"$/m.test(shOut)) {
    fail.push(`${envName} declares no registry, but install.sh carries a registry pin — adopters would be routed off their own registry`);
  }

  if (!shOut.includes(`https://${host}/install.sh`)) fail.push("install.sh was not pinned to the host");
  if (!shOut.includes(env.pkg)) fail.push(`install.sh was not pinned to ${env.pkg}`);
  if (shOut.includes("raw.githubusercontent.com/svayam-opensource/governed-agentic-dev-framework")) {
    fail.push("install.sh still carries a raw.githubusercontent URL for our own artefact");
  }
  if (!psOut.includes(`https://${host}/install.ps1`)) fail.push("install.ps1 was not pinned to the host");
  // THE WINDOWS PINS, BOTH WAYS ROUND — the same contract install.sh is held to above.
  if (!ps1.legacy && !psOut.includes(`$GovPkgDefault      = '${env.pkg}'`)) {
    fail.push(`install.ps1 was not pinned to ${env.pkg} — the Windows installer would install the released client`);
  }
  if (env.registry && !ps1.legacy && !psOut.includes(`$GovRegistryDefault = '${env.registry}'`)) {
    fail.push(`install.ps1 was not pinned to the ${envName} registry ${env.registry}`);
  }
  if (!env.registry && /^\$GovRegistryDefault\s*=\s*'[^']+'$/m.test(psOut)) {
    fail.push(`${envName} declares no registry, but install.ps1 carries one — adopters would be routed off their own registry`);
  }

  // PROD PINS SOMETHING THAT CANNOT MOVE. A branch name serves whatever lands on it next, which is the
  // `main` pin this site exists to replace (#231). A gov release tag, or a full commit sha where the
  // release predates the installer (1.2.2 was built from c05aa80, which has no install.sh).
  if (envName === "prod" && !(RELEASE_TAG.test(env.ref) || /^[0-9a-f]{40}$/.test(env.ref))) {
    fail.push(`prod pins '${env.ref}', which can move — pin a gov release tag (gov-work-<semver>) or a full commit sha`);
  }

  // Versioned pairs: each must pin its OWN version, never the environment's.
  for (const v of cfg.versioned ?? []) {
    const bare = releaseVersion(v);
    const p = join(out, "v", bare, "install.sh");
    if (!existsSync(p)) { fail.push(`missing /v/${bare}/install.sh`); continue; }
    const t = readFileSync(p, "utf8");
    if (!t.startsWith("#!")) fail.push(`/v/${bare}/install.sh does not begin with a shebang`);
    if (!t.includes(`@svayam-opensource/gov@${bare}`)) fail.push(`/v/${bare}/install.sh is not pinned to gov@${bare}`);
    if (!t.includes(`https://${host}/v/${bare}/install.sh`)) fail.push(`/v/${bare}/install.sh does not point its retry hint at itself`);
  }

  // SCRIPTS ONLY: the page is the portal's. Any emitted page is a regression to the old site.
  for (const p of pagesIn(out)) fail.push(`${p} was emitted — this host serves scripts only; the page is the portal's /install`);

  // versions.json IS the scripts' pins, read back out of the SERVED files — never the build's own variables.
  const served = JSON.parse(readFileSync(join(out, "versions.json"), "utf8"));
  const versionedSh = Object.fromEntries((cfg.versioned ?? []).map(releaseVersion)
    .filter((v) => existsSync(join(out, "v", v, "install.sh")))
    .map((v) => [v, readFileSync(join(out, "v", v, "install.sh"), "utf8")]));
  for (const m of versionsMismatches(served, { sh: shOut, versioned: versionedSh })) fail.push(m);
  if (served.env !== envName || served.ref !== env.ref) fail.push(`versions.json names env '${served.env}' ref '${served.ref}', not ${envName} at ${env.ref}`);

  // The redirect target follows the DN rule, slug `portal`, from this one place.
  const portalOut = readFileSync(join(out, "PORTAL"), "utf8").trim();
  if (!ORIGIN.test(portalOut) || portalOut !== `https://${dnFor(cfg, envName, cfg.portal_slug)}`) {
    fail.push(`PORTAL is '${portalOut}', not ${envName}'s portal by the DN rule (${portal})`);
  }

  for (const f of ["install.sh", "install.ps1", "versions.json", "CNAME", "PORTAL", "robots.txt"]) {
    if (!existsSync(join(out, f))) fail.push(`missing ${f}`);
  }

  if (fail.length) {
    console.error(`\nverify FAILED (${fail.length}):`);
    for (const f of fail) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  const pinNames = ["GOV_INSTALL_URL", "GOV_PKG", ...(env.registry ? ["GOV_REGISTRY"] : [])];
  console.log(`  verify: served install.sh IS ${env.ref}'s, differing only in ${pinNames.length} pins (${pinNames.join(", ")}) · versions.json equals them · no page`);
}
