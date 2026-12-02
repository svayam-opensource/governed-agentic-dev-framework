// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/** A ProcessRunner that answers from a function and records every call — the unit tests' stand-in for gov. */
import type { ProcessRunner, RunResult } from "../../src/core/runner";

export const answer = (body: Record<string, unknown>, code = 0): RunResult =>
  ({ code, stdout: `${JSON.stringify({ contract: 1, ...body })}\n`, stderr: "", notFound: false });

export const failure = (
  code: string, message: string, extra: Record<string, unknown> = {}, fix?: string, errorExtra: Record<string, unknown> = {},
): RunResult => answer({ ok: false, error: { code, message, ...(fix ? { fix } : {}), ...errorExtra }, ...extra }, 1);

export class StubRunner implements ProcessRunner {
  readonly calls: string[][] = [];
  constructor(private readonly reply: (args: readonly string[]) => RunResult) {}
  async run(cmd: string, args: readonly string[]): Promise<RunResult> {
    this.calls.push([cmd, ...args]);
    return this.reply(args);
  }
}
