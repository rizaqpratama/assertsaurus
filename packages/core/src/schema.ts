import { z } from "zod";

const httpUrl = z.url({ protocol: /^https?$/, error: "expected an http:// or https:// URL" });
const captureMode = z.enum(["off", "on", "on_failure"]);

const apiClient = z.strictObject({
  baseUrl: httpUrl,
  headers: z.record(z.string(), z.string()).default({}),
  timeoutMs: z.int().positive().optional(),
});

// `prefault({})` runs an omitted section through its own schema, so nested defaults still apply.
export const configSchema = z.strictObject({
  web: z
    .strictObject({
      baseUrl: httpUrl.optional(),
      browser: z.enum(["chromium", "firefox", "webkit"]).default("chromium"),
      headless: z.boolean().default(true),
      timeoutMs: z.int().positive().default(30_000),
    })
    .prefault({}),
  api: z
    .strictObject({
      clients: z.record(z.string(), apiClient).default({}),
    })
    .prefault({}),
  execution: z
    .strictObject({
      workers: z.union([z.literal("auto"), z.int().positive()]).default("auto"),
      fullyParallel: z.boolean().default(false),
      retries: z.int().nonnegative().default(0),
      testTimeoutMs: z.int().positive().default(60_000),
    })
    .prefault({}),
  reporting: z
    .strictObject({
      allure: z
        .strictObject({
          enabled: z.boolean().default(true),
          resultsDir: z.string().min(1).default("allure-results"),
        })
        .prefault({}),
      junit: z
        .strictObject({
          enabled: z.boolean().default(true),
          outputFile: z.string().min(1).default("test-results/junit.xml"),
        })
        .prefault({}),
      artifacts: z
        .strictObject({
          screenshot: captureMode.default("on_failure"),
          trace: captureMode.default("on_failure"),
        })
        .prefault({}),
    })
    .prefault({}),
});

export type AssertsaurusConfig = z.output<typeof configSchema>;
export type ApiClientConfig = z.output<typeof apiClient>;
