import type { ApiClientConfig } from "@assertsaurus/core";
import { test as base, type APIRequestContext } from "@playwright/test";

export * from "@playwright/test";

export interface AssertsaurusOptions {
  /** Named HTTP clients, normally filled in from `api.clients` in assertsaurus.yaml. */
  apiClients: Record<string, ApiClientConfig>;
}

export interface AssertsaurusFixtures {
  /** The native Playwright request context for a configured client, e.g. `api("orders").get("/123")`. */
  api: (client: string) => APIRequestContext;
}

export const test = base.extend<AssertsaurusOptions & AssertsaurusFixtures>({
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
