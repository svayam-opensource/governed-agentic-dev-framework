# gh recorder (dev tool for the gov sandbox, plan 01 T01)

Stands in for `gh`, runs the real one, and writes every call down, so the sandbox's fake `gh` is built from the
real list of calls and replies. Not shipped to users.

```
node scripts/gh-recorder/setup.mjs <launcher-folder>      # writes gh + gh.cmd, prints the PATH line for ONE terminal
# in that terminal:  GH_RECORD_FILE=<outside any repo>/tour.jsonl, launcher folder first on PATH
# ...run the tour with real gov (needs a real, signed-in gh)...
node scripts/gh-recorder/summarize.mjs tour.jsonl          # the table of call shapes
node scripts/gh-recorder/summarize.mjs tour.jsonl --fixtures <dir> --map <your-login>=sandbox-you
```

- Tokens, Authorization headers and URL credentials are redacted before anything is written.
- The raw recording holds real logins and repo names: keep it outside every repository. Only fixtures that went
  through `--map` and were reviewed by a person may be committed.
- A real `gh` that is a `.cmd`/`.bat` is not supported (gh installs as `gh.exe`).
- Tests: `NODE_OPTIONS='--import tsx' npx mocha --extensions ts test/sandbox/gh-recorder.test.ts`
