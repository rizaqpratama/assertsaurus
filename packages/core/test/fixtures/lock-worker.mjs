// Takes the locks over and over, and reports any moment when someone else held them too.
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { lockResources } from "../../dist/index.js";

const [directory, witness, rounds, crash] = process.argv.slice(2);
const options = { directory, owner: `worker ${process.pid}`, waitTimeoutMs: 30_000 };

if (crash) {
  await lockResources({ a: "exclusive" }, options);
  process.kill(process.pid, "SIGKILL");
}

let overlaps = 0;
for (let i = 0; i < Number(rounds); i++) {
  // Opposite orders would deadlock if locks were taken one by one.
  const writer = i % 3 !== 0;
  const mode = writer ? "exclusive" : "shared";
  const release = await lockResources(process.pid % 2 ? { a: mode, b: mode } : { b: mode, a: mode }, options);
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
