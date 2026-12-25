import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "assertsaurus";

const logFile = () => join(process.env.OUT_DIR!, "locks.log");
const log = (line: string) => appendFileSync(logFile(), `${line}\n`);
// Workers can start seconds apart on a busy machine, so tests that must overlap wait for each other.
const logged = (...lines: string[]) =>
  expect.poll(() => readFileSync(logFile(), "utf8").split("\n"), { timeout: 30_000 }).toEqual(expect.arrayContaining(lines));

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
  test.use({
    resources: { "merchant:123": "exclusive" },
    // Settled just before the wait begins.
    resourceWaitTimeoutMs: async ({}, use, { title }) => {
      log(`${title} arrived`);
      await use(200);
    },
  });
  for (const name of ["one", "two"]) {
    test(name, async () => {
      await logged("one arrived", "two arrived");
      await sleep(1500);
    });
  }
});

test.describe("any merchant", { tag: "@pool" }, () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ resources: { merchant: "any" } });
  // Hooks see the same item as the test.
  test.beforeEach(({ resource }) => log(`start ${resource("merchant").id}`));
  test.afterEach(({ resource }) => log(`end ${resource("merchant").id}`));

  for (const name of ["one", "two", "three", "four"]) {
    test(name, async ({ resource }) => {
      const { id, token } = resource("merchant");
      expect(token).toBe(`test-token-${id}`);
      // Only possible if both items can be in use at once.
      await logged("start 123", "start 456");
    });
  }
});

test("asked for nothing", { tag: "@no-pool" }, ({ resource }) => {
  resource("merchant");
});
