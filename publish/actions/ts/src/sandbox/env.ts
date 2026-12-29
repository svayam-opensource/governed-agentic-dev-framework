// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The environment of the sandbox's process tree, and only that tree. It is built, never exported to the user's shell or
 * written to a profile, the registry or the system PATH.
 */
import * as path from "node:path";
import type { Layout } from "./layout.js";

/** Variables that could point a sandbox process at the real GitHub, or hand it a real credential. */
const STRIPPED = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_HOST", "GH_CONFIG_DIR", "GOV_SETUP_CODE", "GIT_ASKPASS", "SSH_ASKPASS"];

export function sandboxEnv(l: Layout, base: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const pathKey = Object.keys(base).find((k) => k.toLowerCase() === "path") ?? "PATH";
  const drop = new Set(STRIPPED.map((k) => k.toLowerCase()));
  for (const [k, v] of Object.entries(base)) {
    if (!drop.has(k.toLowerCase()) && k !== pathKey) env[k] = v;
  }
  env[pathKey] = l.bin + (base[pathKey] ? path.delimiter + base[pathKey] : "");
  env.HOME = l.home;
  if (platform === "win32") env.USERPROFILE = l.home;
  env.GIT_CONFIG_GLOBAL = l.gitconfig;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GOV_SANDBOX = "1";
  env.GOV_YES = "1";   // gov's own switch for "Proceed?": the sandbox's context is always the sandbox, so it never asks
  env.GOV_SANDBOX_STATE = l.state;
  env.GOV_SANDBOX_ROOT = l.root;   // inside, HOME is the sandbox's: `gov sandbox ...` finds its folder from this
  return env;
}
