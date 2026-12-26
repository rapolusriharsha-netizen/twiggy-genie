import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
const base = "http://127.0.0.1:39903";
const server = spawn(
  process.execPath,
  ["--experimental-sqlite", "server.mjs"],
  {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "39903",
      DB: ":memory:",
      TWIGGY_TEST_EXPIRY: "1",
      TWIGGY_MODEL: "off",
      NODE_ENV: "production",
      PUBLIC_ORIGIN: base,
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
async function request(path, token, body, code = 200, origin = base) {
  const res = await fetch(base + path, {
    headers: {
      origin,
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(res.status, code, path);
  assert.equal(res.headers.get("x-powered-by"), null);
  assert.match(
    res.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  if (code === 200) return res.json();
}
try {
  await once(server.stdout, "data");
  await request("/healthz");
  for (const path of [
    "/api/profile",
    "/api/memory",
    "/api/orders/active",
    "/api/groups/unknown",
    "/twiggy.db",
    "/.env",
    "/.git/config",
  ])
    await request(path, "no", null, 401);
  await request("/mcp", "no", {}, 401);
  const profile = {
    diet: "veg",
    city: "Bengaluru",
    allergens: ["peanut"],
    budget: 1000,
  };
  await request("/api/eval/token", "", profile, 403, "https://foreign.example");
  await request("/api/eval/token", "", { ...profile, budget: -1 }, 400);
  await request("/api/eval/token", "", { ...profile, uid: "other" }, 400);
  const fresh = async () =>
    (await request("/api/eval/token", "", profile)).token;
  const a = await fresh(),
    b = await fresh();
  await request("/mcp", a, {}, 403, "https://foreign.example");
  await request("/api/chat", a, { message: "a".repeat(20000) }, 413);
  const run = (token, name, data = {}, status) =>
    request("/api/tools/" + name, token, data, status);
  const d = (await run(a, "get_menu", { restaurant_id: "R001" })).dishes[0];
  for (const bad of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.2 },
    { price: 1 },
    { uid: "other" },
  ])
    await run(a, "add_to_cart", { dish_id: d.id, ...bad }, 400);
  for (const token of [a, b])
    await run(token, "add_to_cart", { dish_id: d.id });
  const preview = await run(a, "preview_order");
  const payload = { confirmation_id: preview.confirmation_id };
  await run(b, "place_order", payload, 400);
  await pause(160);
  await run(a, "place_order", payload, 400);
  const ticket = await run(a, "preview_order");
  const attempts = await Promise.all(
    [1, 2].map(() =>
      fetch(base + "/api/tools/place_order", {
        method: "POST",
        headers: {
          authorization: "Bearer " + a,
          "content-type": "application/json",
        },
        body: JSON.stringify({ confirmation_id: ticket.confirmation_id }),
      }),
    ),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 400]);
  await request("/api/logout", a, {});
  await request("/api/profile", a, null, 401);
  await run(a, "view_cart", {}, 401);
  await run(b, "view_cart");
  console.log(
    "Security regressions passed: origin, private files, schema, isolation, expiry, concurrent replay and logout",
  );
} finally {
  server.kill();
}
