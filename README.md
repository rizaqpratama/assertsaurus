# Assertsaurus

> Batteries-included, native-first test automation for quality engineers.

Assertsaurus is a proposed TypeScript automation framework powered by Playwright Test. It focuses on removing setup and configuration boilerplate while keeping native libraries accessible and supporting web, API, mobile, database, messaging and AI testing.

**Status: early development, not on npm yet.** Working today: `init` to set up a project, one config file with environment profiles, web and API tests, and default reports. The `doctor` and `run` commands and the other integrations in the design are not built yet.

## Try it

Needs Node 22.12+ and pnpm.

```sh
pnpm install
pnpm --filter example-hybrid exec playwright install chromium
pnpm build
pnpm --filter example-hybrid test
```

[`examples/hybrid`](./examples/hybrid) creates an order through an API, then checks it in the browser.

## Set up a project

`assertsaurus init` creates a project with a small demo shop, so its tests pass before you connect your own app:

```sh
npx assertsaurus init my-tests
```

This will work once the package is on npm. Until then, build this repo and run `node packages/assertsaurus/dist/cli.js init my-tests`; the `npm install` step it suggests can't find `assertsaurus` yet.

- `--ci github` adds a GitHub Actions workflow that runs the tests and keeps the HTML report. In a subfolder of a Git repository, it goes to the top of the repository, where GitHub looks for it. Commit your lockfile too: the workflow installs from it.
- `--preset web` or `--preset api` includes only that kind of test.
- Existing files are kept. `package.json` and `.gitignore` are only added to.
- If you already have a Playwright config, it adds `assertsaurus.yaml` without examples and shows the import to change.

## How it works

`assertsaurus.yaml` holds the settings. Every field is optional.

```yaml
web:
  baseUrl: "${env.SHOP_URL}"
api:
  clients:
    orders:
      baseUrl: "${env.ORDERS_URL}"
      headers:
        Authorization: "Bearer ${env.ORDERS_TOKEN}"
```

`playwright.config.ts` turns it into normal Playwright configuration. Native settings passed here win.

```ts
import { defineConfig } from "assertsaurus/config";

export default defineConfig({ testDir: "tests" });
```

Tests use native Playwright fixtures, plus `api` for named HTTP clients.

```ts
import { expect, test } from "assertsaurus";

test("order page", async ({ api, page }) => {
  const order = await (await api("orders").post("/orders", { data: { quantity: 1 } })).json();
  await page.goto(`/orders/${order.id}`);
  await expect(page.getByRole("heading", { name: "Order" })).toBeVisible();
});
```

### Browsers

Tests run in Chromium. To use several browsers, list them:

```yaml
web:
  browser: [chromium, firefox, webkit]
```

Every test then runs once per browser, API tests included. Pick one for a run with `--project=firefox`. Setting `projects` or `use.browserName` in `playwright.config.ts` replaces the list.

### Reports

Each run writes an HTML report, Allure results and a JUnit file. Open the HTML report with `npx playwright show-report`. Allure results need [Allure](https://allurereport.org) to view. Turn any of them off with `enabled: false` under `reporting.html`, `reporting.allure` or `reporting.junit`.

### Environments and overrides

Put the differences for each environment under `environments`, then pick one with `ASSERTSAURUS_ENV=staging`.

```yaml
web:
  baseUrl: http://localhost:3000
environments:
  staging:
    web:
      baseUrl: https://staging.example.com
```

To change one setting for one run, set a variable named after it:

| Setting | Variable |
| --- | --- |
| `web.baseUrl` | `ASSERTSAURUS_WEB_BASE_URL` |
| `execution.workers` | `ASSERTSAURUS_EXECUTION_WORKERS` |
| `api.clients.orders.baseUrl` | `ASSERTSAURUS_API_CLIENTS_ORDERS_BASE_URL` |

When a setting is given in several places, the later one wins: defaults, the file, the profile, `ASSERTSAURUS_*` variables, native settings in `playwright.config.ts`, then Playwright's command-line flags.

- Sections merge field by field. Any other value is replaced.
- Variables can change a client that is in the file, but can't add one. Headers have no variable: use `${env.NAME}` in the file.
- Separate browsers with commas: `ASSERTSAURUS_WEB_BROWSER=chromium,firefox`.
- An empty variable counts as not set. A misspelled `ASSERTSAURUS_*` variable is an error.

Good to know:

- When the `CI` variable is set, a leftover `test.only` fails the run.
- Unknown fields, bad values and unset environment variables stop the run before any test starts.
- `assertsaurus.yaml` is read from the folder you run Playwright in. If it is missing, defaults apply.
- Failed tests keep a trace, plus a screenshot for web tests. **Traces are not redacted** and can contain request headers such as tokens. Set `reporting.artifacts.trace: off` if that is a concern.
- Paths follow Playwright's URL rules: with `baseUrl: https://x.test/v1`, a request to `/orders` goes to `https://x.test/orders`. Use `https://x.test/v1/` and `orders` to keep the prefix.

Run all checks with `pnpm typecheck` and `pnpm test`.

## Design

Read the [Architecture and product design — v0.1](./docs/superpowers/specs/2026-12-23-assertsaurus-design.md) for the agreed principles, architecture, configuration, test grouping and parallel execution, Chainosaurus interoperability, roadmap and open decisions.

Assertsaurus is designed to work independently and integrate optionally with Testsaurus and Chainosaurus.
