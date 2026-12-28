// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * The fake gh's state: small JSON files in one folder (gov sandbox, plan T02).
 *
 * gov runs several `gh` calls at once, so a write must never tear and two writers must never lose each other's
 * change:
 *   - every read-modify-write happens inside `update()`, which holds a per-file lock (a `wx` lock file);
 *   - a write goes to a temp file and is renamed over the target (a reader sees the old or the new file, never half);
 *   - a lock older than STALE_MS belongs to a process that died, and is taken over.
 * Rename-over can fail on Windows while another process has the target open for reading, so it is retried.
 *
 * One file per repository or project keeps each write small and the lock narrow.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const STALE_MS = 30_000;
const LOCK_WAIT_MS = 10_000;

/** Block this thread for `ms` without spinning (the fake is a short-lived, synchronous program). */
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export class Store {
  constructor(readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(name: string): string {
    if (name.includes("..") || path.isAbsolute(name)) throw new Error(`store: refusing the path '${name}'`);
    return path.join(this.dir, name);
  }

  /** Read a JSON file, or `fallback` when it does not exist. A file that is not valid JSON is an error, not a fallback. */
  read<T>(name: string, fallback: T): T {
    let text: string;
    try { text = fs.readFileSync(this.file(name), "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback; // no file yet: the state starts empty
      throw e;
    }
    return JSON.parse(text) as T;
  }

  /** Atomic write: temp file, then rename over the target (retried: Windows refuses while a reader has it open). */
  write(name: string, value: unknown): void {
    const target = this.file(name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    let lastErr: unknown;
    for (let i = 0; i < 40; i++) {
      try { fs.renameSync(tmp, target); return; } catch (e) {
        lastErr = e;
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") break;
        sleep(10 + i * 5);
      }
    }
    try { fs.rmSync(tmp, { force: true }); } catch { /* a leftover temp file is harmless; the error below is what matters */ }
    throw new Error(`store: could not replace '${name}'`, { cause: lastErr });
  }

  /** Run `fn` while holding the lock for `name`; the lock is always released. */
  withLock<T>(name: string, fn: () => T): T {
    const lock = `${this.file(name)}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    const deadline = Date.now() + LOCK_WAIT_MS;
    let fd: number | null = null;
    for (let wait = 5; fd === null; wait = Math.min(wait * 2, 80)) {
      try { fd = fs.openSync(lock, "wx"); } catch (e) {
        // EEXIST: someone holds it. On Windows a lock another process is deleting right now answers EPERM/EACCES
        // for a moment ("delete pending"): that is contention too, not a failure.
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "EEXIST" && code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") throw e;
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > STALE_MS) { fs.rmSync(lock, { force: true }); continue; }
        } catch { sleep(5); continue; /* the holder released it between our two looks: try to take it now */ }
        if (Date.now() > deadline) throw new Error(`store: could not lock '${name}' within ${LOCK_WAIT_MS} ms`, { cause: e });
        sleep(wait);
      }
    }
    try { return fn(); } finally {
      try { fs.closeSync(fd); } catch { /* already closed */ }
      try { fs.rmSync(lock, { force: true }); } catch { /* a stale lock is taken over after STALE_MS */ }
    }
  }

  /** The safe read-modify-write: lock, read (or `fallback`), let `fn` change a copy, write it back, return what `fn` returned. */
  update<T, R>(name: string, fallback: T, fn: (state: T) => R): R {
    return this.withLock(name, () => {
      const state = this.read<T>(name, fallback);
      const out = fn(state);
      this.write(name, state);
      return out;
    });
  }
}
