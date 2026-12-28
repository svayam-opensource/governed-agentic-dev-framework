// Test helper (not a test): increments a counter in a Store N times, to prove two processes never lose an update.
import { Store } from "../../../src/sandbox/fake-gh/store.js";
const [dir, n] = [process.argv[2]!, Number(process.argv[3])];
const store = new Store(dir);
for (let i = 0; i < n; i++) store.update("counter.json", { n: 0 }, (s) => { s.n++; });
