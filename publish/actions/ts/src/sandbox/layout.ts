// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Where everything of the sandbox lives: ONE folder, `<home>/.gov-sandbox`. Nothing outside it is read or written.
 * Inside, `home/` is the HOME the sandbox's processes see, so gov's own `~/.gov` is `home/.gov` there and the real one
 * is never reached.
 */
import * as path from "node:path";

export const SANDBOX_DIR = ".gov-sandbox";
export const MARKER_FILE = ".sandbox";
export const ORG = "acme";
export const GOV_REPO = "gov_repo";
export const LOGIN = "sandbox-you";

export interface Layout {
  readonly root: string;
  readonly marker: string;
  readonly home: string;
  readonly govDir: string;
  readonly orgDir: string;
  readonly govRepo: string;
  readonly state: string;
  readonly remotes: string;
  readonly bareGovRepo: string;
  readonly bin: string;
  readonly gitconfig: string;
}

export function layoutOf(realHome: string): Layout { return layoutAt(path.join(realHome, SANDBOX_DIR)); }

/** The layout of a sandbox folder at `root`. Inside the sandbox HOME is the sandbox's, so its commands find the root by this. */
export function layoutAt(root: string): Layout {
  const home = path.join(root, "home");
  const govDir = path.join(home, ".gov");
  const orgDir = path.join(govDir, ORG);
  return {
    root, marker: path.join(root, MARKER_FILE), home, govDir, orgDir,
    govRepo: path.join(orgDir, GOV_REPO),
    state: path.join(root, "state"),
    remotes: path.join(root, "remotes"),
    bareGovRepo: path.join(root, "remotes", ORG, `${GOV_REPO}.git`),
    bin: path.join(root, "bin"),
    gitconfig: path.join(root, "gitconfig"),
  };
}

/** git wants forward slashes in a config value, on every OS. */
export const fwd = (p: string): string => p.replace(/\\/g, "/");
