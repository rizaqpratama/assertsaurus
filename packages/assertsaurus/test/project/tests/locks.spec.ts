import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "assertsaurus";

const log = (line: string) => appendFileSync(join(process.env.OUT_DIR!, "locks.log"), `${line}\n`);

// Together they take longer than one test may, so this also shows that waiting is not counted.
test.describe("same merchant", { tag: "@locks" }, () => {
  test.describe.configure({ mode: "parallel", timeout: 1500 });
  test.use({ resources: { "merchant:123": "exclusive", catalog: "shared" } });
  // The lock covers hooks as well as the test.
  test.beforeEach(() => log("start"));
  test.afterEach(() => log("end"));

  for (const name of ["one", "two", "three", "four"]) {
    test(name, () => sleep(700));
  }
});

test.describe("impatient", { tag: "@impatient" }, () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ resources: { "merchant:123": "exclusive" }, resourceWaitTimeoutMs: 200 });
  for (const name of ["one", "two"]) test(name, () => sleep(1500));
});
