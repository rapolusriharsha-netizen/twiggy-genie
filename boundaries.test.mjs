import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import data from "./data/dishes.json" with { type: "json" };
import all from "./data/restaurants.json" with { type: "json" };

const remote = process.argv.includes("--live");
const base = remote
  ? "https://twiggy-genie-3sh8.onrender.com"
  : "http://127.0.0.1:39887";
const server = remote
  ? null
  : spawn(process.execPath, ["--experimental-sqlite", "server.mjs"], {
      env: {
        ...process.env,
        PORT: "39887",
        HOST: "127.0.0.1",
        DB: ":memory:",
        TWIGGY_MODEL: "off",
        REQUIRE_POSTGRES: "0",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
const clients = [];
const city = "Bengaluru";
const stores = all.filter((r) => r.city === city && r.is_open);
const menu = (r) => data.filter((d) => d.restaurant_id === r.id);
const dishes = stores.flatMap(menu);
const ids = (a) => a.map((x) => x.id).sort();
async function connect(extra = {}) {
  const res = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      city,
      diet: "nonveg",
      allergens: [],
      budget: 2001,
      ...extra,
    }),
  });
  assert.equal(res.status, 200);
  const { token } = await res.json();
  const headers = { Authorization: "Bearer " + token };
  const c = new Client({ name: "twiggy-boundaries", version: "1" });
  clients.push(c);
  await c.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers },
    }),
  );
  const call = async (name, args = {}, deny = false) => {
    const out = await c.callTool({ name, arguments: args });
    assert.equal(!!out.isError, deny, name + " " + JSON.stringify(args));
    return out.structuredContent;
  };
  call.chat = async (message) => {
    const r = await fetch(base + "/api/chat", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ message }),
    });
    assert.equal(r.status, 200);
    return JSON.parse((await r.text()).trim().split("\n").at(-1));
  };
  return call;
}
const line = (d, quantity = 1) => ({ dish_id: d.id, quantity });
try {
  if (server) await once(server.stdout, "data");
  const r = stores[0],
    list = menu(r);
  // Choose the restaurant coordinates, then offset by exactly 0.01 degrees north (4 minutes).
  const c = await connect({ lat: r.lat, lng: r.lng });
  const offset = await connect({ lat: r.lat + 0.01, lng: r.lng });
  const get = async (a, filters = {}) =>
    (await a("get_menu", { restaurant_id: r.id, ...filters })).dishes;
  const zero = await get(c),
    shifted = await get(offset);
  assert.equal(zero.length, list.length);
  for (const d of list) {
    assert.equal(zero.find((x) => x.id === d.id).eta_minutes, d.prep_minutes);
    assert.equal(
      shifted.find((x) => x.id === d.id).eta_minutes,
      d.prep_minutes + 4,
    );
  }
  const edge = Math.min(...list.map((x) => x.prep_minutes)) + 4;
  for (const max_eta of [edge - 1, edge]) {
    const hits = (await offset("search_restaurants", { max_eta })).restaurants;
    assert.equal(
      hits.some((x) => x.id === r.id),
      max_eta === edge,
    );
    assert.deepEqual(
      ids(await get(offset, { max_eta })),
      ids(list.filter((x) => x.prep_minutes + 4 <= max_eta)),
    );
  }
  const basket = await offset("set_cart", {
    items: [line(list[0], 2), line(list[1])],
  });
  assert.equal(
    basket.eta_minutes,
    Math.max(list[0].prep_minutes, list[1].prep_minutes) + 4,
  );
  for (const min_rating of [0, r.rating, r.rating + 0.01, 5]) {
    const hits = (await c("search_restaurants", { min_rating })).restaurants;
    assert.deepEqual(
      ids(hits),
      ids(stores.filter((x) => x.rating >= min_rating)),
    );
    assert(hits.every((x, i) => i === 0 || hits[i - 1].rating >= x.rating));
    assert.deepEqual(
      ids(await get(c, { min_rating })),
      ids(list.filter((x) => x.rating >= min_rating)),
    );
  }
  await c("search_restaurants", { min_rating: 5.01 }, true);
  await c("get_menu", { restaurant_id: r.id, min_rating: -1 }, true);
  console.log(
    "ETA, cart prep, inclusive cutoffs, restaurant and dish ratings passed",
  );
  const jain = await connect({ diet: "jain", allergens: ["dairy"] });
  const egg = await connect({ diet: "eggetarian" });
  const allergic = await connect({ diet: "eggetarian", allergens: ["egg"] });
  const jd = (d) => d.veg_type === "veg" && d.jain_friendly;
  const eggDish = dishes.find((d) => d.veg_type === "egg");
  await egg("add_to_cart", line(eggDish));
  await allergic("add_to_cart", line(eggDish), true);
  await egg("set_cart", { items: [] });
  await egg(
    "add_to_cart",
    line(dishes.find((d) => d.veg_type === "nonveg")),
    true,
  );
  await jain(
    "add_to_cart",
    line(
      dishes.find(
        (d) =>
          d.veg_type === "veg" &&
          !d.jain_friendly &&
          !d.allergens.includes("dairy"),
      ),
    ),
    true,
  );
  await jain(
    "add_to_cart",
    line(dishes.find((d) => jd(d) && d.allergens.includes("dairy"))),
    true,
  );
  await jain(
    "add_to_cart",
    line(dishes.find((d) => jd(d) && !d.allergens.includes("dairy"))),
  );
  const target = stores.find(
    (x) =>
      menu(x).some(jd) && menu(x).some((d) => d.veg_type === "veg" && !jd(d)),
  );
  for (const [client, filters, eligible] of [
    [jain, { diet: "nonveg" }, (d) => jd(d) && !d.allergens.includes("dairy")],
    [egg, { veg: true }, (d) => d.veg_type === "veg"],
    [
      allergic,
      { diet: "nonveg" },
      (d) => d.veg_type !== "nonveg" && !d.allergens.includes("egg"),
    ],
    [c, { veg: true, diet: "jain" }, jd],
    [
      egg,
      { diet: "jain", exclude_allergens: ["dairy"] },
      (d) => jd(d) && !d.allergens.includes("dairy"),
    ],
  ]) {
    const hits = (await client("search_restaurants", filters)).restaurants;
    assert.deepEqual(
      ids(hits),
      ids(stores.filter((x) => menu(x).some(eligible))),
    );
    const result = await client("get_menu", {
      restaurant_id: target.id,
      ...filters,
    });
    assert.deepEqual(ids(result.dishes), ids(menu(target).filter(eligible)));
  }
  console.log(
    "Jain, eggetarian, vegetarian intersections and allergies passed",
  );
  const exact = await connect({ budget: list[0].price * 2 });
  await exact("add_to_cart", line(list[0]));
  await exact("add_to_cart", line(list[0]));
  const before = await exact("view_cart");
  assert.equal(before.total, list[0].price * 2);
  await exact("add_to_cart", line(list[1]), true);
  await exact("set_cart", { items: [line(list[0]), line(list[0], 2)] }, true);
  assert.deepEqual(await exact("view_cart"), before);
  const at = [
    { dish_id: "D0151", quantity: 11 },
    { dish_id: "D0157", quantity: 2 },
  ];
  const over = [
    { dish_id: "D0001", quantity: 5 },
    { dish_id: "D0002", quantity: 1 },
  ];
  const limited = await connect({ budget: 2000 });
  await limited("set_cart", { items: over }, true);
  for (const [items, total] of [
    [at, 2000],
    [over, 2001],
  ]) {
    const cart = await c("set_cart", { items });
    assert.equal(cart.total, total);
    const ticket = await c("preview_order");
    assert.equal(ticket.requires_second_confirmation, total > 2000);
    const args = { confirmation_id: ticket.confirmation_id };
    if (total > 2000) await c("place_order", args, true);
    const order = await c("place_order", {
      ...args,
      second_confirmation: total > 2000,
    });
    assert.equal(order.total, total);
    await c("cancel_order", { order_id: order.order_id });
  }
  console.log(
    "Atomic cart, duplicate lines, exact budget, ₹2000 and ₹2001 passed",
  );
  const chat = await connect({
    diet: "veg",
    budget: 1000,
    lat: r.lat,
    lng: r.lng,
  });
  const ans = await chat.chat(
    "masala dosa within 30 minutes under ₹400 rated 4.7+",
  );
  assert(ans.approval, ans.text);
  const cart = await chat("view_cart");
  assert(
    stores.find((x) => x.id === cart.items[0].restaurant_id).rating >= 4.7,
  );
  assert(cart.total < 400 && cart.eta_minutes <= 30 && cart.total > 30);
  await chat.chat("make it two");
  assert.deepEqual(await chat("view_cart"), cart);
  const other = await connect({ diet: "nonveg", budget: 500 });
  const noMatch = await other.chat("masala dosa rated 5 stars within 1 minute");
  assert(!noMatch.approval && !noMatch.offer);
  assert.equal((await other("view_cart")).total, 0);
  console.log(
    "Time versus price, rating, impossible match and follow-up budget passed",
  );
} finally {
  await Promise.allSettled(clients.map((c) => c.close()));
  server?.kill();
}
