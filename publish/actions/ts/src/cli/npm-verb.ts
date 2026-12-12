// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd. — part of the OSS governed-agentic-dev-framework.
/**
 * `gov npm install <@svayam/package>[@range] [--global]` — install a licensed Svayam package with the LICENCE KEY
 * (PRJ-121 F165 9d, Policy Owner 2026-12-07: the licence entitles the download; `gov` stays IAM-free; ruling B: an
 * install verb, not a login that leaves a token behind).
 *
 * The personal key is exchanged at the licence service for a ~15-minute registry token whose reach is the account's
 * entitled packages (evidence → @svayam/gov-check, deploy → @svayam/gov-cicd, infra → @svayam/gov-infra). The token
 * reaches npm only through the ENVIRONMENT of that one npm run: the npm config gov hands npm names the variable, never
 * the value, and is removed when npm exits. Nothing that outlives the run holds the token — no ~/.npmrc line goes stale.
 *
 * The key, the token and the Basic credential never reach stdout or stderr: npm's text is scrubbed of all three.
 */
import { GOV_CHECK_PACKAGE, GOV_CHECK_REGISTRY, PUBLIC_REGISTRY, REGISTRY_AUTH_ENV, registryBasicAuth, type RegistryTokenResult } from "./licence-verb.js";
import { flagBool } from "./args.js";
import { LICENCE_ACCOUNT, LICENCE_KEY_ENV, type OsKeychain } from "../security/keychain.js";

/** `@svayam/<name>` with an optional version or range. Anything else is refused before the key is read. */
const SPEC = /^@svayam\/[a-z0-9][a-z0-9._-]*(@[A-Za-z0-9.^~<>=| *+-]+)?$/;

export interface NpmDeps {
  readonly keychain: OsKeychain;
  /** POST <api>/registry-token {personalKey, org?} → a short-lived npm read token. */
  registryToken(personalKey: string): Promise<RegistryTokenResult>;
  /** The person's own npm user config (their ~/.npmrc, or NPM_CONFIG_USERCONFIG) — null when there is none. */
  readUserConfig(): string | null;
  /**
   * Run npm with `args`, `config` as its user config file (written privately, removed afterwards), and `env` ADDED
   * to the process environment.
   */
  runNpm(args: readonly string[], config: string, env: Readonly<Record<string, string>>): { status: number; stderr: string };
}

export interface NpmResult { readonly code: number; readonly lines: readonly string[] }

const USAGE = "usage: gov npm install <@svayam/package>[@version-range] [--global]";

const scrub = (text: string, secrets: readonly (string | undefined)[]): string =>
  secrets.reduce<string>((t, s) => (s && s.length >= 8 ? t.split(s).join("[redacted]") : t), text);

/**
 * The npm config for the run: the person's own config with every line for the registry host dropped (an SSO token
 * there would win over `_auth` and read as that person), then the registry lines. The credential is `${VAR}`.
 */
export function npmRunConfig(userConfig: string | null): string {
  const host = new URL(GOV_CHECK_REGISTRY).host;
  const kept = (userConfig ?? "").split(/\r?\n/).filter((l) => !l.trim().startsWith(`//${host}/`) && !/^\s*@svayam:registry\s*=/.test(l));
  while (kept.length && kept[kept.length - 1]!.trim() === "") kept.pop();
  return [...kept, `@svayam:registry=${GOV_CHECK_REGISTRY}`, `//${host}/:_auth=\${${REGISTRY_AUTH_ENV}}`, `//${host}/:_authToken=`, ""].join("\n");
}

/** npm's arguments. Both registries are flags as well (see npmInstallArgs in licence-verb: an inherited registry wins over a file). */
export const npmRunArgs = (spec: string, global: boolean): string[] =>
  ["install", ...(global ? ["--global"] : []), "--no-audit", "--no-fund", `--registry=${PUBLIC_REGISTRY}`, `--@svayam:registry=${GOV_CHECK_REGISTRY}`, spec];

export async function npmCommand(positionals: readonly string[], flags: Readonly<Record<string, string | boolean>>, deps: NpmDeps): Promise<NpmResult> {
  // `--global <spec>`: the parser hands a flag the next token, so the spec may arrive as --global's value.
  const globalValue = typeof flags.global === "string" ? flags.global : undefined;
  const given = globalValue !== undefined ? [...positionals, globalValue] : positionals;
  if (given[0] !== "install" || given.length !== 2) return { code: 2, lines: [USAGE] };
  const spec = given[1]!;
  if (!SPEC.test(spec)) return { code: 2, lines: [`gov npm install: ${spec} is not a Svayam package — give @svayam/<name>, e.g. @svayam/gov-cicd`, USAGE] };
  if (spec === GOV_CHECK_PACKAGE || spec.startsWith(`${GOV_CHECK_PACKAGE}@`)) {
    return { code: 2, lines: ["gov npm install: gov-check goes where gov's loader finds it — use `gov licence install`."] };
  }
  const global = flagBool(flags, "global");

  const key = await deps.keychain.get(LICENCE_ACCOUNT);
  if (!key) return { code: 1, lines: [`gov npm install: no personal key — run \`gov licence login\` first (or set ${LICENCE_KEY_ENV}).`] };
  const tok = await deps.registryToken(key);
  if (!tok.ok) return { code: 1, lines: [`gov npm install: the licence service gave no registry token — ${scrub(tok.reason, [key])}`] };

  const auth = registryBasicAuth(tok.token);
  const secrets = [key, tok.token, auth];
  const r = deps.runNpm(npmRunArgs(spec, global), npmRunConfig(deps.readUserConfig()), { [REGISTRY_AUTH_ENV]: auth });
  if (r.status !== 0) {
    const tail = r.stderr.trim().split("\n").filter(Boolean).slice(-2).join(" · ");
    const why = /E40[13]\b|\b40[13]\b/.test(r.stderr) ? " — is the package among your licence's entitlements? (`gov licence status`)" : "";
    return { code: 1, lines: [`gov npm install: npm could not install ${spec}${tail ? `: ${scrub(tail, secrets)}` : ""}${why}`] };
  }
  return { code: 0, lines: [`installed ${spec}${global ? " (global)" : ""} with your licence — no npm credential was left on disk.`] };
}
