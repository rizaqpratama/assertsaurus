import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, expect, test, vi } from "vitest";
import { lockResources, type LockOptions, type Resources } from "../src/index.js";

// Lets one test hand the lock an outdated listing. Everything else uses the real file system.
vi.mock("node:fs", async (original) => {
  const real = await original<typeof fs>();
  return { ...real, readdirSync: vi.fn(real.readdirSync) };
});

const worker = fileURLToPath(new URL("./fixtures/lock-worker.mjs", import.meta.url));
const newFolder = () => mkdtempSync(join(tmpdir(), "assertsaurus-locks-"));

let directory: string;
beforeEach(() => {
  directory = newFolder();
});

const take = (resources: Resources, pools: LockOptions["pools"] = {}, waitTimeoutMs = 5000) =>
  lockResources(resources, { directory, owner: "a pool user", waitTimeoutMs, pools });
const lock = async (resources: Resources, owner = "a test", waitTimeoutMs = 5000) =>
  (await lockResources(resources, { directory, owner, waitTimeoutMs })).release;

function runWorker(...args: string[]) {
  return new Promise<{ exitCode: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, [worker, ...args]);
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (exitCode) => done({ exitCode, output }));
  });
}

test("shared users overlap, and unrelated resources don't wait for each other", async () => {
  const releases = [
    await lock({ catalog: "shared" }),
    await lock({ catalog: "shared", "merchant:1": "exclusive" }),
    await lock({ "merchant:2": "exclusive" }),
  ];
  for (const release of releases) release();
  expect(readdirSync(directory)).toEqual([]);
});

test("a waiting exclusive user goes before shared users that come later", async () => {
  const order: string[] = [];
  const first = await lock({ a: "shared" });
  const writer = lock({ a: "exclusive" }).then((release) => (order.push("writer"), release()));
  const reader = lock({ a: "shared" }).then((release) => (order.push("reader"), release()));
  first();
  await Promise.all([writer, reader]);
  expect(order).toEqual(["writer", "reader"]);
});

test("a claim based on an outdated listing can't get ahead of the holder", async () => {
  const unrelated = await lock({ b: "exclusive" });
  const release = await lock({ a: "exclusive" });
  // As if it had looked before the others arrived: it takes number 1, below the holder's 2.
  vi.mocked(readdirSync).mockReturnValueOnce([]);
  await expect(lock({ a: "exclusive" }, "late", 100)).rejects.toThrow("Waited 0.1s for a");
  release();
  unrelated();
});

test("waiting is bounded, says who is ahead and leaves the queue", async () => {
  const release = await lock({ "merchant:1": "exclusive" }, "refund an order");
  await expect(lock({ "merchant:1": "shared" }, "other", 100)).rejects.toThrow(
    new RegExp(`Waited 0\\.1s for merchant:1\\. Still ahead:\\n  - refund an order \\(process ${process.pid}\\)`),
  );
  expect(readdirSync(directory)).toHaveLength(1);
  release();
});

test("a wrong mode is explained", async () => {
  await expect(lock({ a: "write" as "shared" })).rejects.toThrow('resources.a: expected "exclusive", "shared" or "any"');
});

test("a crashed process loses its lock", async () => {
  await runWorker(directory, newFolder(), "0", "crash");
  expect(readdirSync(directory)).toHaveLength(1);
  const release = await lock({ a: "exclusive" });
  release();
  expect(readdirSync(directory)).toEqual([]);
});

const merchants = { merchant: [1, 2] };

test("pool users get different items, and the next one waits for whichever is freed", async () => {
  const first = await take({ merchant: "any" }, merchants);
  const second = await take({ merchant: "any" }, merchants);
  expect([first.chosen, second.chosen]).toEqual([{ merchant: 1 }, { merchant: 2 }]);
  const third = take({ merchant: "any" }, merchants);
  await expect(take({ merchant: "any" }, merchants, 100)).rejects.toThrow("Waited 0.1s for any merchant.");
  second.release();
  expect((await third).chosen).toEqual({ merchant: 2 });
  (await third).release();
  first.release();
  expect(readdirSync(directory)).toEqual([]);
});

test("a pool leaves out items that are locked by name, and the other way round", async () => {
  const releaseFirst = await lock({ "merchant:1": "shared" });
  const pooled = await take({ merchant: "any" }, merchants);
  expect(pooled.chosen).toEqual({ merchant: 2 });
  await expect(lock({ "merchant:2": "shared" }, "other", 100)).rejects.toThrow("a pool user");
  releaseFirst();
  pooled.release();
  // One test may combine both.
  const both = await take({ "merchant:1": "exclusive", merchant: "any" }, merchants);
  expect(both.chosen).toEqual({ merchant: 2 });
  both.release();
});

test("an outdated listing can't get a pool item that is taken", async () => {
  const first = await take({ merchant: "any" }, merchants);
  const second = await take({ merchant: "any" }, merchants);
  first.release();
  // It takes number 1, below the holder's 2, and must still end up with the free item.
  vi.mocked(readdirSync).mockReturnValueOnce([]);
  const late = await take({ merchant: "any" }, { merchant: [2, 1] });
  expect(late.chosen).toEqual({ merchant: 1 });
  second.release();
  late.release();
});

test("a claim that has not chosen yet counts for the whole pool", async () => {
  const first = await take({ merchant: "any" }, merchants);
  // As it was a moment ago, before it wrote down its choice.
  rmSync(join(directory, readdirSync(directory).find((file) => file.endsWith(".chosen"))!));
  await expect(take({ merchant: "any" }, merchants, 100)).rejects.toThrow("Waited 0.1s for any merchant.");
  first.release();
});

test("mistakes with pools are explained", async () => {
  await expect(take({ account: "any" }, merchants)).rejects.toThrow("resources.account: no such pool. Configured pools: merchant");
  await expect(take({ merchant: "exclusive" }, merchants)).rejects.toThrow('Use "any", or name one item, such as "merchant:1"');
  await expect(take({ "a:1": "shared", a: "any" }, { a: [1] })).rejects.toThrow("already names every item");
});

test("many processes never share a pool item", async () => {
  const witness = newFolder();
  const results = await Promise.all(Array.from({ length: 8 }, () => runWorker(directory, witness, "30", "pool")));
  expect(results).toEqual(results.map(() => ({ exitCode: 0, output: '{"overlaps":0}\n' })));
  expect(readdirSync(directory)).toEqual([]);
}, 60_000);

test("many processes never overlap or deadlock", async () => {
  const witness = newFolder();
  const results = await Promise.all(Array.from({ length: 8 }, () => runWorker(directory, witness, "30")));
  expect(results).toEqual(results.map(() => ({ exitCode: 0, output: '{"overlaps":0}\n' })));
  expect(readdirSync(directory)).toEqual([]);
}, 60_000);
