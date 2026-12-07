// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd. — part of the OSS governed-agentic-dev-framework.
/** `gov npm` wiring: the real keychain, licence service, user npm config and npm (see npm-verb.ts). */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgv } from "./args.js";
import { npmCommand } from "./npm-verb.js";
import { httpRegistryToken, LICENCE_API, licenceOrgId } from "./licence-run.js";
import { createKeychain } from "../security/keychain.js";
import { runResult } from "../run-process.js";

/** The person's npm user config: NPM_CONFIG_USERCONFIG, else ~/.npmrc. */
export function userNpmrcPath(env: Readonly<Record<string, string | undefined>>, home: string = os.homedir()): string {
  return env.NPM_CONFIG_USERCONFIG || env.npm_config_userconfig || path.join(home, ".npmrc");
}

export async function runNpm(argv: readonly string[]): Promise<number> {
  const parsed = parseArgv(argv);
  if ("error" in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const env = process.env;
  const r = await npmCommand(parsed.positionals, parsed.flags, {
    keychain: createKeychain(),
    registryToken: httpRegistryToken(env.GOV_LICENCE_API || LICENCE_API, fetch, licenceOrgId(env)),
    readUserConfig: () => { try { return fs.readFileSync(userNpmrcPath(env), "utf8"); } catch { /* no ~/.npmrc: npm runs on defaults */ return null; } },
    runNpm: (args, config, extra) => {
      // A private folder for the run's config. It names the credential's variable, never its value; removed after.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gov-npm-"));
      const file = path.join(dir, "npmrc");
      try {
        fs.writeFileSync(file, config, { mode: 0o600 });
        const res = runResult("npm", args, {
          env: { ...env, ...extra, NPM_CONFIG_USERCONFIG: file, npm_config_userconfig: file },
          pgm: "gov-work:cli:npm", fn: "runNpm",
        });
        return { status: res.status, stderr: res.stderr };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  });
  for (const line of r.lines) (r.code === 2 ? process.stderr : process.stdout).write(`${line}\n`);
  return r.code;
}
