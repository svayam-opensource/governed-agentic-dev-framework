// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import type { Parsed } from "./args.js";
import type { World } from "./world.js";

/** What a handler gets. */
export interface Ctx {
  readonly w: World;
  readonly a: Parsed;
  /** The directory the call was made from: `gh pr view` with no argument means "the current git branch". */
  readonly cwd: string;
  /** Standard input, read only when a handler asks for it. */
  readonly stdin: () => string;
}

/**
 * What a handler answers. `json` is a value (the router applies --jq to it and prints it); `text` is printed as
 * it is. `newline` says whether the JSON ends with a newline: `gh api` prints the body as it came (none), the
 * other commands print a line.
 */
export interface Out {
  readonly json?: unknown;
  readonly text?: string;
  readonly stderr?: string;
  readonly newline?: boolean;
}
