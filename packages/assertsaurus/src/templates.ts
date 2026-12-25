import type { Preset } from "./init.js";
import { COMMANDS, type Manager } from "./manager.js";

const DEMO_URL = "http://127.0.0.1:4317";

const settingsHeader = `# Assertsaurus settings. Every field is optional.
# Use "\${env.NAME}" for values that come from environment variables, such as tokens.
`;

export function settings(presets: Preset[]): string {
  const web = `
web:
  baseUrl: ${DEMO_URL}
`;
  const api = `
api:
  clients:
    shop:
      baseUrl: ${DEMO_URL}
`;
  return settingsHeader + (presets.includes("web") ? web : "") + (presets.includes("api") ? api : "");
}

/** For projects that already have a base URL and tests of their own: nothing here takes effect yet. */
export const adoptedSettings = `${settingsHeader}
# web:
#   baseUrl: https://my-app.example.com
# api:
#   clients:
#     orders:
#       baseUrl: https://orders.example.com
`;

export const playwrightConfig = `import { defineConfig } from "assertsaurus/config";

// Any Playwright setting can go here, and it wins over assertsaurus.yaml.
export default defineConfig({
  testDir: "e2e",
  // Starts the demo shop. Delete this and e2e/demo-server.mjs once you test your own app.
  webServer: { command: "node e2e/demo-server.mjs", url: "${DEMO_URL}" },
});
`;

export interface WorkflowOptions {
  /** The project's folder inside the repository, or "" for the top. */
  folder: string;
  manager: Manager;
  browsers: "all" | "chromium" | "none";
}

export function githubWorkflow({ folder, manager, browsers }: WorkflowOptions): string {
  const { ciInstall, exec } = COMMANDS[manager];
  const defaults = folder ? `    defaults:\n      run:\n        working-directory: ${JSON.stringify(folder)}\n` : "";
  const install = `
      # Install every browser listed under web.browser in assertsaurus.yaml.
      - name: Install browsers
        run: ${exec} playwright install --with-deps${browsers === "chromium" ? " chromium" : ""}`;
  return `name: Playwright Tests
on:
  push:
    branches: [main, master]
  pull_request:
    branches: [main, master]
permissions:
  contents: read
jobs:
  test:
    timeout-minutes: 60
    runs-on: ubuntu-latest
${defaults}    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
      - name: Install dependencies
        run: ${ciInstall}${browsers === "none" ? "" : install}
      - name: Run tests
        run: ${exec} playwright test
        # Pass the variables assertsaurus.yaml needs:
        # env:
        #   ASSERTSAURUS_ENV: staging
        #   ORDERS_TOKEN: \${{ secrets.ORDERS_TOKEN }}
      # The report holds traces of failed tests, which can contain tokens. Anyone who can
      # read the repository can download it. Remove this step if that is a concern.
      - uses: actions/upload-artifact@v7
        if: \${{ !cancelled() }}
        with:
          name: playwright-report
          path: ${JSON.stringify(`${folder ? `${folder}/` : ""}playwright-report/`)}
          retention-days: 30
`;
}

export const demoServer = `// A tiny shop, so the example tests have something to test.
import { createServer } from "node:http";

const orders = new Map();

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "${DEMO_URL}");
  const send = (status, type, body) => res.writeHead(status, { "content-type": type }).end(body);

  if (req.method === "POST" && pathname === "/api/orders") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const order = { id: orders.size + 1, item: JSON.parse(body).item };
    orders.set(String(order.id), order);
    send(201, "application/json", JSON.stringify(order));
  } else if (orders.has(pathname.replace("/api/orders/", ""))) {
    send(200, "application/json", JSON.stringify(orders.get(pathname.replace("/api/orders/", ""))));
  } else if (pathname === "/") {
    const onclick = "document.querySelector('p').textContent = 'Added to cart'";
    send(200, "text/html", \`<h1>Demo shop</h1><button onclick="\${onclick}">Add to cart</button><p></p>\`);
  } else {
    send(404, "text/plain", "Not found");
  }
}).listen(${new URL(DEMO_URL).port}, "127.0.0.1");
`;

export const examples: Record<Preset, string> = {
  web: `import { expect, test } from "assertsaurus";

test("add an item to the cart", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByText("Added to cart")).toBeVisible();
});
`,
  api: `import { expect, test } from "assertsaurus";

test("create an order and read it back", async ({ api }) => {
  const created = await api("shop").post("/api/orders", { data: { item: "egg" } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  const order = await api("shop").get(\`/api/orders/\${id}\`);
  expect(await order.json()).toEqual({ id, item: "egg" });
});
`,
};
