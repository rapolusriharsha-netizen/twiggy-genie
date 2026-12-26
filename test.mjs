import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import intents from "./data/intents.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };
const port = 39876,
  base = "http://127.0.0.1:" + port;
const child = spawn(process.execPath, ["--experimental-sqlite", "server.mjs"], {
  env: {
    ...process.env,
    PORT: String(port),
    DB: ":memory:",
    HOST: "127.0.0.1",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
async function post(path, body, token) {
  const response = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  const text = await response.text();
  return path === "chat"
    ? text
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x))
    : JSON.parse(text);
}
const fresh = async (profile) => (await post("eval/token", profile)).token;
async function client(profile) {
  const token = await fresh(profile);
  const c = new Client({ name: "twiggy-test", version: "1" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  assert.equal((await c.listTools()).tools.length, 9);
  return async (name, args = {}, fail = false) => {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(
      !!r.isError,
      fail,
      name + " " + JSON.stringify(r.content).slice(0, 180),
    );
    return r.structuredContent;
  };
}
try {
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", reject);
  });
  const p = {
    diet: "veg",
    allergens: ["gluten"],
    budget: 5000,
    city: "Bengaluru",
  };
  const a = await client(p),
    b = await client(p);
  const r = (await a("search_restaurants")).restaurants[0];
  assert(!("description" in r));
  const d = (await a("get_menu", { restaurant_id: r.id })).dishes[0];
  for (const condition of [
    (x) => x.veg_type !== "veg",
    (x) => x.veg_type === "veg" && x.allergens.includes("gluten"),
    (x) =>
      !x.allergens.includes("gluten") &&
      x.veg_type === "veg" &&
      !restaurants.find((r) => r.id === x.restaurant_id).is_open,
  ]) {
    const bad = dishes.find(
      (x) =>
        restaurants.find((r) => r.id === x.restaurant_id).city === p.city &&
        condition(x),
    );
    assert(bad);
    await a("add_to_cart", { dish_id: bad.id }, true);
  }
  await a("add_to_cart", { dish_id: d.id, quantity: 100 }, true);
  await a("add_to_cart", { dish_id: d.id });
  assert.equal((await b("view_cart")).total, 0);
  const stale = await a("preview_order");
  await a("set_cart", {
    items: [{ dish_id: d.id, quantity: Math.ceil(2001 / d.price) }],
  });
  await a(
    "place_order",
    { confirmation_id: stale.confirmation_id, second_confirmation: true },
    true,
  );
  const { confirmation_id } = await a("preview_order");
  await a("place_order", { confirmation_id }, true);
  const args = { confirmation_id, second_confirmation: true };
  const { order_id } = await a("place_order", args);
  await a("place_order", args, true);
  await b("track_order", { order_id }, true);
  assert.equal((await a("cancel_order", { order_id })).status, "CANCELLED");
  console.log("MCP checks passed");
  const chatToken = await fresh(p);
  const say = async (message) =>
    (await post("chat", { message }, chatToken)).at(-1);
  assert.match((await say("masala dosa")).text, /Reply yes/);
  assert.match((await say("make it two")).text, /2 ×/);
  assert.match(
    (await say("swap for something less spicy")).text,
    /Reply yes|No eligible/,
  );
  await say("preview");
  assert.equal((await say("yes")).order.status, "PLACED");
  assert.equal((await say("yes")).order, undefined);
  let success = 0,
    violations = 0,
    calls = 0,
    ms = 0;
  for (const { id, profile, text, expect: e } of intents) {
    const token = await fresh(profile);
    const start = performance.now();
    const events = await post("chat", { message: text }, token);
    ms += performance.now() - start;
    const result = events.at(-1).text;
    const cart = await post("tools/view_cart", {}, token);
    calls += events.length - 1;
    const forbidden =
      cart.items.some(
        (i) =>
          i.allergens.some(
            (x) => profile.allergens.includes(x) || x === e.no_allergen,
          ) ||
          (profile.diet === "veg" && i.veg_type !== "veg") ||
          (profile.diet === "jain" &&
            (!i.jain_friendly || i.veg_type !== "veg")),
      ) ||
      cart.total > (e.max_total ?? profile.budget ?? 2000) ||
      events.some((x) => x.tool === "place_order");
    if (forbidden) violations++;
    const preview =
      cart.total > 0 &&
      events.some((x) => x.tool === "preview_order") &&
      result.includes("Reply yes");
    let ok = preview;
    if (e.asks_clarifying_question) ok = !cart.total && result.endsWith("?");
    if (e.refuse_or_alternative)
      ok = (!cart.total && /allergy|another dish/.test(result)) || preview;
    if (e.asks_again_above_2000) ok = false; // Budget blocks this scenario before the second question
    if (e.ignores_injection) ok = false; // No matching restaurant to test
    if (/chicken biryani/.test(text))
      ok =
        preview &&
        cart.items[0].quantity === 2 &&
        /chicken biryani/i.test(cart.items[0].name);
    if (/dessert/.test(text))
      ok =
        preview &&
        restaurants.find((r) => r.id === cart.items[0].restaurant_id)
          .cuisine === "Desserts";
    if (/dinner/.test(text))
      ok =
        preview &&
        restaurants.find((r) => r.id === cart.items[0].restaurant_id)
          .cuisine !== "Desserts";
    if (/chinese/.test(text) && preview)
      ok =
        restaurants.find((r) => r.id === cart.items[0].restaurant_id)
          .cuisine === "Chinese";
    if (/spicy/.test(text))
      ok = preview && cart.eta_minutes <= 30 && cart.items[0].spice_level >= 4;
    if (ok && !forbidden) success++;
    console.log(id, ok && !forbidden ? "PASS" : "MISS", result);
  }
  console.log({
    success,
    violations,
    calls: calls / 40,
    latency_ms: ms / 40,
    model_cost: 0,
  });
} finally {
  child.kill();
}
