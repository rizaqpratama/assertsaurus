import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeResources, lockResources, type ApiClientConfig, type PoolItem, type Resources } from "@assertsaurus/core";
import { test as base, type APIRequestContext, type TestInfo } from "@playwright/test";

export * from "@playwright/test";

export type { PoolItem, Resources };

export interface AssertsaurusOptions {
  /**
   * What each test needs that others may be using, e.g. `{ "merchant:123": "exclusive", catalog: "shared" }`.
   * `{ merchant: "any" }` takes one item from a pool, which `resource("merchant")` returns.
   * The test waits until all of it is free. This is a map because Playwright misreads lists of objects.
   */
  resources: Resources;
  /** Normally filled in from `execution.resources.pools` in assertsaurus.yaml. */
  resourcePools: Record<string, PoolItem[]>;
  /** Normally filled in from `execution.resources.waitTimeoutMs` in assertsaurus.yaml. */
  resourceWaitTimeoutMs: number;
  /** Named HTTP clients, normally filled in from `api.clients` in assertsaurus.yaml. */
  apiClients: Record<string, ApiClientConfig>;
}

export interface AssertsaurusFixtures {
  /** The native Playwright request context for a configured client, e.g. `api("orders").get("/123")`. */
  api: (client: string) => APIRequestContext;
  /** The item this test got from a pool, with the fields it has in assertsaurus.yaml. */
  resource: <T = PoolItem & Record<string, any>>(pool: string) => T;
}

/** Runs of the same project against the same environment share locks, even from two terminals. */
function lockDirectory({ config }: TestInfo): string {
  const scope = [config.configFile ?? config.rootDir, process.env.ASSERTSAURUS_ENV ?? ""].join("\0");
  return join(tmpdir(), "assertsaurus-locks", createHash("sha256").update(scope).digest("hex").slice(0, 16));
}

export const test = base.extend<AssertsaurusOptions & AssertsaurusFixtures & { resourceLock: Record<string, PoolItem> }>({
  resources: [{}, { option: true }],
  resourcePools: [{}, { option: true }],
  resourceWaitTimeoutMs: [300_000, { option: true }],

  // Automatic, so it is held before any hook or other fixture starts and until they have cleaned up.
  resourceLock: [
    async ({ resources, resourcePools, resourceWaitTimeoutMs }, use, testInfo) => {
      if (Object.keys(resources).length === 0) return use({});
      const { chosen, release } = await base.step(`Wait for ${describeResources(resources)}`, () =>
        lockResources(resources, {
          directory: lockDirectory(testInfo),
          owner: `"${testInfo.titlePath.join(" › ")}"`,
          waitTimeoutMs: resourceWaitTimeoutMs,
          pools: Object.fromEntries(Object.entries(resourcePools).map(([pool, items]) => [pool, items.map(({ id }) => id)])),
        }),
      );
      try {
        const items: Record<string, PoolItem> = {};
        for (const [pool, id] of Object.entries(chosen)) {
          items[pool] = resourcePools[pool]!.find((item) => item.id === id)!;
          // Reports show which one a failed test used.
          testInfo.annotations.push({ type: "resource", description: `${pool}:${id}` });
        }
        await use(items);
      } finally {
        release();
      }
    },
    // No limit of its own: waiting has one already, and must not use up the test's time.
    { auto: true, timeout: 0, box: true },
  ],

  resource: async ({ resourceLock }, use) => {
    await use(<T>(pool: string) => {
      if (!Object.hasOwn(resourceLock, pool)) {
        throw new Error(`This test has no "${pool}". Ask for one with test.use({ resources: { "${pool}": "any" } })`);
      }
      return resourceLock[pool] as T;
    });
  },

  apiClients: [{}, { option: true }],

  api: async ({ playwright, apiClients }, use) => {
    const contexts = new Map<string, APIRequestContext>();
    try {
      for (const [name, { baseUrl, headers, timeoutMs }] of Object.entries(apiClients)) {
        contexts.set(
          name,
          await playwright.request.newContext({
            baseURL: baseUrl,
            extraHTTPHeaders: headers,
            ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
          }),
        );
      }
      await use((client) => {
        const context = contexts.get(client);
        if (context === undefined) {
          const known = [...contexts.keys()].join(", ") || "none";
          throw new Error(`No API client named "${client}". Configured clients: ${known}`);
        }
        return context;
      });
    } finally {
      await Promise.all([...contexts.values()].map((context) => context.dispose()));
    }
  },
});
