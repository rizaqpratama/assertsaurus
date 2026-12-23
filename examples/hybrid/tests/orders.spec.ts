import { expect, test } from "assertsaurus";

test("create an order", { tag: ["@orders", "@api"] }, async ({ api }) => {
  const response = await api("orders").post("/api/orders", { data: { quantity: 1 } });
  expect(response.status()).toBe(201);
});

test("an order made through the API shows up on its page", { tag: ["@orders", "@web"] }, async ({ api, page }) => {
  const order = await (await api("orders").post("/api/orders", { data: { quantity: 3 } })).json();

  await page.goto(`/orders/${order.id}`);

  await expect(page.getByRole("heading", { name: `Order ${order.id}` })).toBeVisible();
  await expect(page.getByText("Quantity: 3")).toBeVisible();
});
