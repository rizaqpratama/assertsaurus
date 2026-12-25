import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockResources, type ApiClientConfig, type Resources } from "@assertsaurus/core";
import { test as base, type APIRequestContext, type TestInfo } from "@playwright/test";

export * from "@playwright/test";

export type { Resources };

export interface AssertsaurusOptions {
  /**
   * What each test needs that others may be using, e.g. `{ "merchant:123": "exclusive", catalog: "shared" }`.
   * The test waits until all of it is free. This is a map because Playwright misreads lists of objects.
   */
  resources: Resources;
  /** Normally filled in from `execution.resources.waitTimeoutMs` in assertsaurus.yaml. */
  resourceWaitTimeoutMs: number;
  /** Named HTTP clients, normally filled in from `api.clients` in assertsaurus.yaml. */
  apiClients: Record<string, ApiClientConfig>;
}

export interface AssertsaurusFixtures {
  /** The native Playwright request context for a configured client, e.g. `api("orders").get("/123")`. */
  api: (client: string) => APIRequestContext;
}

/** Runs of the same project against the same environment share locks, even from two terminals. */
function lockDirectory({ config }: TestInfo): string {
  const scope = [config.configFile ?? config.rootDir, process.env.ASSERTSAURUS_ENV ?? ""].join("\0");
  return join(tmpdir(), "assertsaurus-locks", createHash("sha256").update(scope).digest("hex").slice(0, 16));
}

export const test = base.extend<AssertsaurusOptions & AssertsaurusFixtures & { resourceLock: void }>({
  resources: [{}, { option: true }],
  resourceWaitTimeoutMs: [300_000, { option: true }],

  // Automatic, so it is held before any hook or other fixture starts and until they have cleaned up.
  resourceLock: [
    async ({ resources, resourceWaitTimeoutMs }, use, testInfo) => {
      const names = Object.keys(resources);
      if (names.length === 0) return use();
      const release = await base.step(`Wait for ${names.join(", ")}`, () =>
        lockResources(resources, {
          directory: lockDirectory(testInfo),
          owner: `"${testInfo.titlePath.join(" › ")}"`,
          waitTimeoutMs: resourceWaitTimeoutMs,
        }),
      );
      try {
        await use();
      } finally {
        release();
      }
    },
    // No limit of its own: waiting has one already, and must not use up the test's time.
    { auto: true, timeout: 0, box: true },
  ],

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
