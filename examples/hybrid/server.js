// A tiny shop to test against: a JSON API to create orders and a page that shows them.
import { createServer } from "node:http";

const orders = new Map();

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const id = /^\/orders\/(\d+)$/.exec(pathname)?.[1];

  if (req.method === "POST" && pathname === "/api/orders") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const order = { id: orders.size + 1, quantity: Number(JSON.parse(body).quantity) };
    orders.set(String(order.id), order);
    res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify(order));
  } else if (id !== undefined && orders.has(id)) {
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(`<h1>Order ${id}</h1><p>Quantity: ${orders.get(id).quantity}</p>`);
  } else {
    res.writeHead(pathname === "/" ? 200 : 404, { "content-type": "text/html" }).end("<h1>Shop</h1>");
  }
}).listen(4173, "127.0.0.1");
