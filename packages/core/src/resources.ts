import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const resourcesSchema = z.record(
  z.string().min(1),
  z.enum(["exclusive", "shared"], { error: 'expected "exclusive" or "shared"' }),
);

/** Resource names and how each is used. `shared` users can overlap; an `exclusive` one is alone. */
export type Resources = z.output<typeof resourcesSchema>;

export interface LockOptions {
  /** Processes that use the same directory exclude each other. */
  directory: string;
  /** Who is asking, for the message others see when they wait too long. */
  owner: string;
  waitTimeoutMs: number;
}

export class ResourceTimeoutError extends Error {
  override name = "ResourceTimeoutError";
}

interface Claim {
  pid: number;
  owner: string;
  resources: Resources;
}

const POLL_MS = 50;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, but belongs to someone else.
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function conflicts(a: Resources, b: Resources): boolean {
  return Object.entries(a).some(
    ([name, mode]) => Object.hasOwn(b, name) && (mode === "exclusive" || b[name] === "exclusive"),
  );
}

const claimFiles = (directory: string) => readdirSync(directory).filter((file) => file.endsWith(".json"));

/** Queues up behind every claim there is now. Claims sort by name: a number, then a random id. */
function publish(directory: string, claim: Claim): string {
  const last = Math.max(0, ...claimFiles(directory).map((file) => Number.parseInt(file, 10)));
  const file = `${String(last + 1).padStart(12, "0")}-${randomUUID()}.json`;
  // Renamed into place, so nobody reads a half-written claim.
  const draft = join(directory, `${file}.tmp`);
  writeFileSync(draft, JSON.stringify(claim));
  renameSync(draft, join(directory, file));
  return file;
}

/** Claims of running processes that can't be held together with `resources`. */
function findRivals(directory: string, own: string, resources: Resources): { file: string; owner: string }[] {
  return claimFiles(directory).flatMap((file) => {
    if (file === own) return [];
    let claim: Claim;
    try {
      claim = JSON.parse(readFileSync(join(directory, file), "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      // Unreadable, for example while Windows deletes it. Assume the worst; the next poll looks again.
      return [{ file, owner: "an unreadable claim" }];
    }
    if (!isAlive(claim.pid)) {
      // Names are never reused, so this can't remove a claim made in the meantime.
      rmSync(join(directory, file), { force: true });
      return [];
    }
    return conflicts(resources, claim.resources) ? [{ file, owner: `${claim.owner} (process ${claim.pid})` }] : [];
  });
}

/**
 * Waits until all `resources` are free, takes them together, and returns the function that frees them.
 * Works between processes on one machine. Waiting is first come, first served, so nobody starves,
 * and a process that waits holds nothing, so there are no deadlocks. A crashed process loses its claims.
 *
 * Each claim is one file, and the lowest conflicting one holds the resource. Of two processes that
 * claim at the same time, at least the later one sees the other: with a higher claim it waits, and with
 * a lower one it must step back and queue again, as the other may already have found the way clear.
 */
export async function lockResources(
  resources: Resources,
  { directory, owner, waitTimeoutMs }: LockOptions,
): Promise<() => void> {
  const parsed = resourcesSchema.safeParse(resources);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${["resources", ...issue.path].join(".")}: ${issue.message}`);
    throw new TypeError(`Invalid resources:\n${problems.join("\n")}`);
  }

  mkdirSync(directory, { recursive: true });
  const claim: Claim = { pid: process.pid, owner, resources: parsed.data };
  const deadline = Date.now() + waitTimeoutMs;
  let own = publish(directory, claim);
  const release = () => rmSync(join(directory, own), { force: true, maxRetries: 5 });

  try {
    let queued = false;
    for (;;) {
      const rivals = findRivals(directory, own, claim.resources);
      if (!queued && rivals.some(({ file }) => file > own)) {
        release();
        own = publish(directory, claim);
      } else {
        queued = true;
        const ahead = rivals.filter(({ file }) => file < own);
        if (ahead.length === 0) return release;
        if (Date.now() >= deadline) {
          throw new ResourceTimeoutError(
            `Waited ${waitTimeoutMs / 1000}s for ${Object.keys(claim.resources).join(", ")}. Still ahead:\n` +
              ahead.map((rival) => `  - ${rival.owner}`).join("\n") +
              `\nIf nothing is running, delete ${directory}`,
          );
        }
        await sleep(POLL_MS);
      }
    }
  } catch (err) {
    release();
    throw err;
  }
}
