import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { resolve } from "node:path";
const bin = resolve(
  process.env.INSPECTOR_DIR || "work/inspector",
  "node_modules/@modelcontextprotocol/inspector/cli/build/cli.js",
);
const base = "http://127.0.0.1:39902";
const child = spawn(process.execPath, ["--experimental-sqlite", "server.mjs"], {
  env: { ...process.env, PORT: "39902", HOST: "127.0.0.1", DB: ":memory:" },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  await once(child.stdout, "data");
  const login = async () =>
    (
      await (
        await fetch(base + "/api/eval/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            diet: "veg",
            allergens: ["peanut"],
            budget: 500,
            city: "Bengaluru",
          }),
        })
      ).json()
    ).token;
  const a = await login(),
    b = await login();
  function invoke(name, args = {}, deny = false, token = a) {
    const flags = name
      ? [
          "--method",
          "tools/call",
          "--tool-name",
          name,
          ...Object.entries(args).flatMap(([k, v]) => [
            "--tool-arg",
            k + "=" + v,
          ]),
        ]
      : ["--method", "tools/list"];
    let out;
    try {
      out = execFileSync(
        process.execPath,
        [
          bin,
          "--cli",
          base + "/mcp",
          "--transport",
          "http",
          ...flags,
          "--header",
          "Authorization: Bearer " + token,
        ],
        { encoding: "utf8", timeout: 25000, stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      if (
        deny &&
        /Preview expired or invalid|Order not found|Unknown dish|Over profile budget/.test(
          e.stdout + e.stderr,
        )
      ) {
        console.log(name, "rejected");
        return;
      }
      throw Error(
        "Inspector failed on " +
          (name || "tools/list") +
          " " +
          String(e.stderr).replaceAll(token, "[redacted]").slice(-500),
      );
    }
    const result = JSON.parse(out);
    assert.equal(Boolean(result.isError), deny, name);
    console.log(name || "tools/list", deny ? "rejected" : "OK");
    return result.structuredContent || result;
  }
  const tools = invoke().tools;
  for (const name of [
    "search_restaurants",
    "get_menu",
    "view_cart",
    "add_to_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert(tool?.inputSchema && tool.outputSchema);
  }
  const r = invoke("search_restaurants", { max_price: 400 }).restaurants[0];
  const d = invoke("get_menu", { restaurant_id: r.id }).dishes[0];
  assert(d.veg_type === "veg" && !d.allergens.includes("peanut"));
  invoke("add_to_cart", { dish_id: d.id, quantity: 100 }, true);
  invoke("add_to_cart", { dish_id: d.id });
  assert.equal(invoke("view_cart").total, d.price);
  assert.equal(invoke("view_cart", {}, false, b).total, 0);
  invoke("place_order", { confirmation_id: "invalid" }, true);
  const { confirmation_id } = invoke("preview_order");
  const { order_id, status } = invoke("place_order", { confirmation_id });
  assert.equal(status, "PLACED");
  invoke("track_order", { order_id }, true, b);
  assert.equal(invoke("track_order", { order_id }).order_id, order_id);
  assert.equal(invoke("cancel_order", { order_id }).status, "CANCELLED");
  console.log("Inspector CLI verified all eight required tools");
} finally {
  child.kill();
}
