import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mealAt } from "./meals.mjs";
const child = spawn(process.execPath, ["--experimental-sqlite", "server.mjs"], {
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "39901",
    DB: ":memory:",
    TWIGGY_FAST: "1",
    TWIGGY_MODEL: "off",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
const url = "http://127.0.0.1:39901/api/";
const request = (who, path, data) =>
  fetch(url + path, {
    method: data ? "POST" : "GET",
    body: data ? JSON.stringify(data) : undefined,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + who,
    },
    signal: AbortSignal.timeout(10000),
  });
async function api(who, path, body, code = 200) {
  const r = await request(who, path, body);
  assert.equal(r.status, code, path);
  if (code !== 200) return;
  return path === "chat"
    ? (await r.text())
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s))
        .at(-1)
    : r.json();
}
async function stream(who, path) {
  const r = await request(who, path);
  assert.match(r.headers.get("content-type"), /text\/event-stream/);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  return async function next() {
    while (!buf.includes("\n\n")) {
      const { done, value } = await reader.read();
      if (done) return null;
      buf += value;
    }
    const i = buf.indexOf("\n\n"),
      msg = buf.slice(0, i);
    buf = buf.slice(i + 2);
    if (msg.startsWith(":")) return next();
    return JSON.parse(msg.split("data: ")[1]);
  };
}
const login = async (extra = {}) =>
  (
    await api("", "eval/token", {
      diet: "veg",
      city: "Bengaluru",
      budget: 2000,
      allergens: [],
      ...extra,
    })
  ).token;
const tool = (t, n, b = {}, status = 200) => api(t, "tools/" + n, b, status);
try {
  await once(child.stdout, "data");
  const host = await login({ budget: 1000 }),
    friend = await login({ budget: 500 }),
    stranger = await login(),
    outside = await login({ city: "Pune" });
  for (const [hour, label] of [
    [4, "Late night"],
    [5, "Breakfast"],
    [10, "Breakfast"],
    [11, "Lunch"],
    [15, "Evening snacks"],
    [18, "Dinner"],
    [23, "Late night"],
  ]) {
    assert.equal(
      mealAt(new Date(Date.UTC(2026, 0, 1, hour - 5, -30))).label,
      label,
    );
  }
  const recommendations = await api(host, "chat", {
    message: "Show recommendations for right now under 300",
  });
  assert(recommendations.text.includes(mealAt().label));
  assert(
    recommendations.options.every((x) => Number(x.match(/₹(\d+)/)[1]) < 300),
  );
  assert.equal((await tool(host, "view_cart")).total, 0);
  console.log(
    "IST boundaries, filtered recommendations and read-only suggestions passed",
  );
  const restaurant_id = "R001";
  const room = await api(host, "groups", { restaurant_id });
  const path = "groups/" + room.id;
  assert.equal(room.host, true);
  await api(stranger, path, undefined, 400);
  await api(stranger, path + "/events", undefined, 400);
  await api(stranger, "groups/join", { invite: "X".repeat(72) }, 400);
  await api(outside, "groups/join", { invite: room.invite }, 400);
  const changes = await stream(host, path + "/events");
  assert.equal((await changes()).revision, 0);
  const guest = await api(friend, "groups/join", { invite: room.invite });
  assert(!guest.host && !guest.invite);
  assert.equal((await changes()).revision, 1);
  const d = guest.menu.find(
    (x) => x.price > 250 && x.price <= 400 && x.allergens.length,
  );
  assert(d);
  const inc = { dish_id: d.id, delta: 1 };
  const added = await api(friend, path + "/edit", inc);
  assert.equal((await changes()).revision, added.revision);
  assert.equal(added.total, d.price);
  await api(host, path + "/edit", { ...inc, delta: -1 }, 400);
  await api(friend, path + "/edit", inc, 400);
  await api(friend, path + "/edit", { dish_id: "D0002", delta: 1 }, 400);
  await api(friend, path + "/edit", { dish_id: "D0040", delta: 1 }, 400);
  const allergic = await login({ allergens: [d.allergens[0]] });
  await api(allergic, "groups/join", { invite: room.invite }, 400);
  await api(friend, path + "/finish", { revision: added.revision }, 400);
  assert.equal((await tool(friend, "view_cart")).total, 0);
  const final = await api(host, path + "/edit", inc);
  assert.equal((await changes()).revision, final.revision);
  await api(host, path + "/finish", { revision: added.revision }, 400);
  await api(host, path + "/finish", { revision: final.revision });
  assert.equal((await changes()).state, "finalized");
  assert.equal(await changes(), null);
  await api(friend, path + "/edit", inc, 400);
  await api(stranger, "groups/join", { invite: room.invite }, 400);
  assert.equal((await tool(host, "view_cart")).total, 2 * d.price);
  await tool(host, "place_order", { confirmation_id: "fake" }, 400);
  const ticket = await tool(host, "preview_order");
  const order = await tool(host, "place_order", {
    confirmation_id: ticket.confirmation_id,
  });
  console.log(
    "Group isolation, eligibility, guest budget, snapshot consistency and host checkout passed",
  );
  const track = "orders/" + order.order_id + "/events";
  await api(friend, track, undefined, 400);
  await api("", track, undefined, 401);
  const events = await stream(host, track);
  const states = [];
  for (let e = await events(); e; e = await events()) states.push(e.status);
  assert.deepEqual(states, [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]);
  assert.equal((await api(host, "orders/active")).length, 0);
  await tool(host, "cancel_order", { order_id: order.order_id }, 400);
  const replay = await stream(host, track);
  assert.equal((await replay()).status, "DELIVERED");
  assert.equal(await replay(), null);
  await tool(host, "add_to_cart", { dish_id: d.id });
  const prev = await tool(host, "preview_order");
  const second = await tool(host, "place_order", {
    confirmation_id: prev.confirmation_id,
  });
  const cancel = await stream(host, "orders/" + second.order_id + "/events");
  assert.equal((await cancel()).status, "PLACED");
  await tool(host, "cancel_order", { order_id: second.order_id });
  assert.equal((await cancel()).status, "CANCELLED");
  assert.equal(await cancel(), null);
  console.log(
    "SSE lifecycle, unauthorized reads, reconnect and cancellation passed",
  );
} finally {
  child.kill();
}
