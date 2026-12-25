// Takes the locks over and over, and reports any moment when someone else held them too.
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { lockResources } from "../../dist/index.js";

const [directory, witness, rounds, mode] = process.argv.slice(2);
const options = { directory, owner: `worker ${process.pid}`, waitTimeoutMs: 30_000 };

if (mode === "crash") {
  await lockResources({ a: "exclusive" }, options);
  process.kill(process.pid, "SIGKILL");
}

let overlaps = 0;
for (let i = 0; mode === "pool" && i < Number(rounds); i++) {
  // Some name an item themselves, in between those that take any.
  const resources = i % 4 === 0 ? { "p:1": "exclusive" } : { p: "any" };
  const { chosen, release } = await lockResources(resources, { ...options, pools: { p: [1, 2, 3] } });
  const mark = join(witness, String(chosen.p ?? 1));
  try {
    writeFileSync(mark, "", { flag: "wx" });
    if (Math.random() < 0.5) await sleep(Math.random() * 3);
    rmSync(mark);
  } catch {
    overlaps++;
  }
  release();
}
for (let i = 0; mode === undefined && i < Number(rounds); i++) {
  // Opposite orders would deadlock if locks were taken one by one.
  const writer = i % 3 !== 0;
  const use = writer ? "exclusive" : "shared";
  const { release } = await lockResources(process.pid % 2 ? { a: use, b: use } : { b: use, a: use }, options);
  const mark = join(witness, `${writer ? "w" : "r"}-${process.pid}`);
  writeFileSync(mark, "");
  if (Math.random() < 0.5) await sleep(Math.random() * 3);
  const others = readdirSync(witness).filter((file) => !file.endsWith(`-${process.pid}`));
  if (writer ? others.length > 0 : others.some((file) => file.startsWith("w"))) overlaps++;
  if (!existsSync(mark)) overlaps++;
  rmSync(mark);
  release();
}
console.log(JSON.stringify({ overlaps }));
