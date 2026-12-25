import { expect, test } from "assertsaurus";

test("native request uses the base URL", { tag: "@api" }, async ({ request }) => {
  expect((await request.get("/orders/123")).status()).toBe(200);
});

test("a named client sends its own headers", { tag: "@api" }, async ({ api }) => {
  const order = await (await api("orders").get("/orders/123")).json();
  expect(order).toEqual({ id: 123, authorization: "Bearer test-token" });
});

test("native page", { tag: "@web" }, async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Order" })).toBeVisible();
});

test("broken page", { tag: "@fails" }, async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Missing" }).click();
});

test("staging settings", { tag: "@staging" }, async ({ request, api }) => {
  expect((await request.get("/orders/123")).status()).toBe(200);
  expect(await (await api("orders").get("/orders/123")).json()).toMatchObject({
    authorization: "Bearer staging-token",
  });
});

test("unknown client", { tag: "@unknown-client" }, async ({ api }) => {
  await api("payments").get("/");
});
