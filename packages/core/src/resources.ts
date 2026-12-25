import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const resourcesSchema = z.record(
  z.string().min(1),
  z.enum(["exclusive", "shared", "any"], { error: 'expected "exclusive", "shared" or "any"' }),
);

/**
 * Resource names and how each is used. `shared` users can overlap; an `exclusive` one is alone.
 * `any` names a pool, and takes one of its items exclusively.
 */
export type Resources = z.output<typeof resourcesSchema>;

export interface LockOptions {
  /** Processes that use the same directory exclude each other. */
  directory: string;
  /** Who is asking, for the message others see when they wait too long. */
  owner: string;
  waitTimeoutMs: number;
  /** The ids in each pool. Item 123 of pool `merchant` is the resource `merchant:123`. */
  pools?: Record<string, readonly (string | number)[]>;
}

export interface Lock {
  /** The id taken from each pool that was asked for. */
  chosen: Record<string, string | number>;
  release: () => void;
}

export class ResourceTimeoutError extends Error {
  override name = "ResourceTimeoutError";
}

type Locks = Record<string, "exclusive" | "shared">;

interface Claim {
  pid: number;
  owner: string;
  locks: Locks;
  /** One group per pool: the resources of which one will do. */
  anyOf: string[][];
}

interface Rival {
  file: string;
  owner: string;
  /** All it holds or may still take. Unknown if its claim can't be read. */
  locks: Locks | undefined;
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

function conflicts(a: Locks, b: Locks | undefined): boolean {
  if (b === undefined) return true;
  return Object.entries(a).some(
    ([name, mode]) => Object.hasOwn(b, name) && (mode === "exclusive" || b[name] === "exclusive"),
  );
}

const exclusively = (names: string[]): Locks => Object.fromEntries(names.map((name) => [name, "exclusive" as const]));

const claimFiles = (directory: string) => readdirSync(directory).filter((file) => file.endsWith(".json"));

/** Renamed into place, so nobody reads a half-written file. */
function writeWhole(path: string, content: unknown): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(content));
  renameSync(`${path}.tmp`, path);
}

/**
 * What a claim took from its pools goes in a file next to it. The claim itself never changes, as a
 * reader could miss a file that is being replaced. Without this file, a claim counts for whole pools.
 */
const choiceFile = (claimPath: string) => `${claimPath}.chosen`;

function readChoice(claimPath: string): string[] | undefined {
  try {
    return JSON.parse(readFileSync(choiceFile(claimPath), "utf8"));
  } catch {
    return undefined;
  }
}

function remove(claimPath: string): void {
  // The choice goes first: until the claim is gone too, it only counts for more than it holds.
  for (const path of [choiceFile(claimPath), claimPath]) rmSync(path, { force: true, maxRetries: 5 });
}

/** Queues up behind every claim there is now. Claims sort by name: a number, then a random id. */
function publish(directory: string, claim: Claim): string {
  const last = Math.max(0, ...claimFiles(directory).map((file) => Number.parseInt(file, 10)));
  const file = `${String(last + 1).padStart(12, "0")}-${randomUUID()}.json`;
  writeWhole(join(directory, file), claim);
  return file;
}

/** Claims of running processes that overlap with `wanted`. */
function findRivals(directory: string, own: string, wanted: Locks): Rival[] {
  return claimFiles(directory).flatMap((file): Rival[] => {
    if (file === own) return [];
    const path = join(directory, file);
    let claim: Claim;
    try {
      claim = JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      // Unreadable, for example while Windows deletes it. Assume the worst; the next poll looks again.
      return [{ file, owner: "an unreadable claim", locks: undefined }];
    }
    if (!isAlive(claim.pid)) {
      // Names are never reused, so this can't remove a claim made in the meantime.
      remove(path);
      return [];
    }
    const pooled = claim.anyOf.length === 0 ? [] : (readChoice(path) ?? claim.anyOf.flat());
    const locks = { ...claim.locks, ...exclusively(pooled) };
    return conflicts(wanted, locks) ? [{ file, owner: `${claim.owner} (process ${claim.pid})`, locks }] : [];
  });
}

/** One free resource from each group, or undefined when there is something to wait for. */
function choose({ locks, anyOf }: Claim, ahead: Rival[]): string[] | undefined {
  if (ahead.some((rival) => conflicts(locks, rival.locks))) return undefined;
  const chosen: string[] = [];
  for (const group of anyOf) {
    const free = group.find((name) => !ahead.some((rival) => conflicts({ [name]: "exclusive" }, rival.locks)));
    if (free === undefined) return undefined;
    chosen.push(free);
  }
  return chosen;
}

function parseResources(resources: Resources, pools: NonNullable<LockOptions["pools"]>) {
  const parsed = resourcesSchema.safeParse(resources);
  const problems = parsed.error?.issues.map((issue) => `${["resources", ...issue.path].join(".")}: ${issue.message}`) ?? [];
  const locks: Locks = {};
  const wanted: string[] = [];
  for (const [name, mode] of Object.entries(parsed.data ?? {})) {
    if (mode === "any") {
      if (Object.hasOwn(pools, name)) wanted.push(name);
      else problems.push(`resources.${name}: no such pool. Configured pools: ${Object.keys(pools).join(", ") || "none"}`);
    } else if (Object.hasOwn(pools, name)) {
      problems.push(`resources.${name}: is a pool. Use "any", or name one item, such as "${name}:${pools[name]![0]}"`);
    } else {
      locks[name] = mode;
    }
  }
  const groups = wanted.map((pool) => {
    // Without the items that the same test also names itself.
    const items = pools[pool]!.map((id) => ({ id, name: `${pool}:${id}` })).filter(({ name }) => !Object.hasOwn(locks, name));
    if (items.length === 0) problems.push(`resources.${pool}: this test already names every item of the pool`);
    return { pool, items };
  });
  if (problems.length > 0) throw new TypeError(`Invalid resources:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  return { locks, groups };
}

/**
 * Waits until all `resources` are free and takes them together.
 * Works between processes on one machine. Waiting is first come, first served, so nobody starves,
 * and a process that waits holds nothing, so there are no deadlocks. A crashed process loses its claims.
 *
 * Each claim is one file, and the lowest conflicting one holds the resource. Of two processes that
 * claim at the same time, at least the later one sees the other: with a higher claim it waits, and with
 * a lower one it must step back and queue again, as the other may already have found the way clear.
 *
 * A claim on a pool counts for every item until it has chosen one, so later claims let it choose first.
 */
export async function lockResources(
  resources: Resources,
  { directory, owner, waitTimeoutMs, pools = {} }: LockOptions,
): Promise<Lock> {
  const { locks, groups } = parseResources(resources, pools);
  const claim: Claim = { pid: process.pid, owner, locks, anyOf: groups.map(({ items }) => items.map(({ name }) => name)) };
  const wanted = { ...locks, ...exclusively(claim.anyOf.flat()) };

  mkdirSync(directory, { recursive: true });
  const deadline = Date.now() + waitTimeoutMs;
  let own = publish(directory, claim);
  const release = () => remove(join(directory, own));

  try {
    let queued = false;
    for (;;) {
      const rivals = findRivals(directory, own, wanted);
      if (!queued && rivals.some(({ file }) => file > own)) {
        release();
        own = publish(directory, claim);
      } else {
        queued = true;
        const ahead = rivals.filter(({ file }) => file < own);
        const names = choose(claim, ahead);
        if (names !== undefined) {
          if (names.length > 0) writeWhole(choiceFile(join(directory, own)), names);
          const chosen = groups.map(({ pool, items }, i) => [pool, items.find(({ name }) => name === names[i])!.id]);
          return { chosen: Object.fromEntries(chosen), release };
        }
        if (Date.now() >= deadline) {
          throw new ResourceTimeoutError(
            `Waited ${waitTimeoutMs / 1000}s for ${describeResources(resources)}. Still ahead:\n` +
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

/** For example `any merchant, catalog`. */
export function describeResources(resources: Resources): string {
  return Object.entries(resources).map(([name, mode]) => (mode === "any" ? `any ${name}` : name)).join(", ");
}
