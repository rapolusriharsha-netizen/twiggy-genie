import express from "express";
import { rateLimit } from "express-rate-limit";
import { openDatabase } from "./storage.mjs";
import {
  createHash,
  randomUUID as uuid,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import restaurants from "./data/restaurants.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };
import { reply } from "./chat.mjs";
import { installLive, stepMs } from "./live.mjs";

const db = openDatabase();
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT,cart TEXT DEFAULT '[]',ticket TEXT);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT REFERENCES users,expires INTEGER);
CREATE TABLE IF NOT EXISTS preferences(uid TEXT PRIMARY KEY REFERENCES users, settings TEXT NOT NULL, since INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid TEXT REFERENCES users,created INTEGER,summary TEXT,cancelled INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS by_user ON orders(uid,created);`);
const sql = (s) => db.prepare(s),
  hash = (s) => createHash("sha256").update(s).digest("hex");
const check = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const cities = {
  Bengaluru: [12.972, 77.595],
  Mumbai: [19.076, 72.878],
  Delhi: [28.614, 77.209],
  Hyderabad: [17.385, 78.487],
  Chennai: [13.083, 80.271],
  Pune: [18.52, 73.857],
};
const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const allergens = z
  .array(
    z.enum([
      "peanut",
      "tree_nut",
      "egg",
      "soy",
      "dairy",
      "gluten",
      "shellfish",
    ]),
  )
  .max(7);
const money = z.number().int().positive().max(10000000);
const profile = z
  .object({
    city: z.enum(Object.keys(cities)),
    diet,
    allergens,
    budget: money.default(2000),
    address: z.string().max(250).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .refine((p) => (p.lat == null) === (p.lng == null));
const login = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(10).max(128),
});
const app = express();
app.disable("x-powered-by");
if (process.env.RENDER === "true") app.set("trust proxy", 1);
const port = Number(process.env.PORT || 3000);
const origins = new Set(
  [
    process.env.PUBLIC_ORIGIN,
    process.env.RENDER_EXTERNAL_URL,
    ...(process.env.NODE_ENV === "production"
      ? []
      : [`http://127.0.0.1:${port}`, `http://localhost:${port}`]),
  ]
    .filter(Boolean)
    .map((v) => new URL(v).origin),
);
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=31536000");
  const origin = req.get("origin");
  if (origin && !origins.has(origin)) return res.sendStatus(403);
  next();
});
app.get("/healthz", (_, res) => {
  // Liveness probes must not continually wake a suspended free database.
  res.json({ ok: true });
});
app.use(
  ["/api", "/mcp"],
  rateLimit({
    windowMs: 60000,
    limit: 1200,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
app.use(
  ["/api/signup", "/api/login"],
  rateLimit({ windowMs: 60000, limit: 15, skipSuccessfulRequests: true }),
);
app.use(express.json({ limit: "16kb" }), express.static("public"));
app.use(
  ["/api/signup", "/api/login", "/api/eval/token"],
  rateLimit({ windowMs: 60000, limit: 90 }),
);
app.post(["/api/signup", "/api/login", "/api/eval/token"], async (req, res) => {
  let id = uuid(),
    email = null,
    password = null,
    p;
  if (req.path != "/api/eval/token") {
    const credentials = login.parse(req.body);
    email = credentials.email;
    const row = sql("SELECT * FROM users WHERE email=?").get(email);
    if (req.path == "/api/login") id = row?.id || id;
    password = (await promisify(scrypt)(credentials.password, id, 64)).toString(
      "hex",
    );
    if (req.path == "/api/login") {
      if (
        !row ||
        !timingSafeEqual(Buffer.from(password), Buffer.from(row.password))
      )
        return res.sendStatus(401);
    } else check(!row, "Email already registered");
  }
  if (req.path != "/api/login") {
    p = profile.parse(email ? req.body.profile : req.body);
    sql("INSERT INTO users(id,email,password,profile) VALUES(?,?,?,?)").run(
      id,
      email,
      password,
      JSON.stringify(p),
    );
  }
  const token = uuid() + uuid();
  sql("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  sql("INSERT INTO sessions VALUES(?,?,?)").run(
    hash(token),
    id,
    Date.now() + 86400000,
  );
  res.set("Cache-Control", "no-store").json({ token });
});
app.use((req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  req.uid =
    token &&
    sql("SELECT uid FROM sessions WHERE hash=? AND expires>?").get(
      hash(token),
      Date.now(),
    )?.uid;
  if (!req.uid) return res.sendStatus(401);
  req.sessionKey = hash(token);
  res.set("Cache-Control", "no-store");
  next();
});
const user = (id) => sql("SELECT * FROM users WHERE id=?").get(id);
app.post("/api/logout", (req, res) => {
  sql("DELETE FROM sessions WHERE hash=?").run(req.sessionKey);
  sql("UPDATE users SET ticket=NULL WHERE id=?").run(req.uid);
  res.json({ ok: true });
});
function memory(uid) {
  const row = sql("SELECT * FROM preferences WHERE uid=?").get(uid);
  const settings = JSON.parse(row?.settings ?? "{}");
  const last = sql(
    "SELECT id,summary FROM orders WHERE uid=? AND cancelled=0 AND created>? ORDER BY created DESC,rowid DESC LIMIT 1",
  ).get(uid, row?.since ?? 0);
  return {
    settings,
    usual: last ? JSON.parse(last.summary).items : [],
    orderId: last?.id,
    save(next, forget = false) {
      sql(
        "INSERT OR REPLACE INTO preferences(uid,settings,since) VALUES(?,?,?)",
      ).run(uid, JSON.stringify(next), forget ? Date.now() : (row?.since ?? 0));
    },
  };
}
app.get("/api/memory", (req, res) => res.json(memory(req.uid)));
app.get("/api/profile", (req, res) =>
  res.json(JSON.parse(user(req.uid).profile)),
);
app.put("/api/profile", (req, res) => {
  const p = profile.parse(req.body);
  sql("UPDATE users SET profile=?,cart='[]',ticket=NULL WHERE id=?").run(
    JSON.stringify(p),
    req.uid,
  );
  res.json(p);
});
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  travel_minutes: z.number(),
  min_eta: z.number(),
  min_price: z.number(),
  is_open: z.boolean(),
});
const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens,
  price: money,
  prep_minutes: money,
  rating: z.number(),
  eta_minutes: money,
});
const line = dish.extend({ quantity: money });
const cart = {
  items: z.array(line),
  total: z.number(),
  eta_minutes: z.number(),
  budget: money,
};
const order = {
  ...cart,
  order_id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
};
const filters = {
  max_price: money.optional(),
  max_eta: money.optional(),
  veg: z.boolean().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  diet: diet.optional(),
  exclude_allergens: allergens.optional(),
};
const item = { dish_id: z.string(), quantity: money.max(100).default(1) };
const oid = { order_id: z.string() };
const specs = {
  search_restaurants: [
    "Open restaurants in your city with eligible dishes. ETA in minutes, prices in INR. min_rating applies to restaurant.",
    {
      ...filters,
      cuisine: z.string().optional(),
      query: z.string().optional(),
    },
    { restaurants: z.array(restaurant) },
  ],
  get_menu: [
    "Eligible dishes only. min_rating applies to dish.",
    { restaurant_id: z.string(), ...filters },
    { dishes: z.array(dish) },
  ],
  add_to_cart: ["Increment a dish in your cart", item, cart],
  set_cart: [
    "Replace entire cart atomically. Empty items clears it.",
    { items: z.array(z.object(item)).max(25) },
    cart,
  ],
  view_cart: ["Current cart", {}, cart],
  preview_order: [
    "Show this summary to user and wait for explicit approval. Expires in five minutes.",
    {},
    {
      ...cart,
      confirmation_id: z.string(),
      expires_at: z.number(),
      requires_second_confirmation: z.boolean(),
    },
  ],
  place_order: [
    "Only after approval. Above INR 2000 ask separately again before setting second_confirmation.",
    {
      confirmation_id: z.string(),
      second_confirmation: z.boolean().optional(),
    },
    order,
  ],
  track_order: ["Get latest order status", oid, order],
  cancel_order: ["Cancel before preparation begins", oid, order],
};
const byId = new Map(dishes.map((d) => [d.id, d]));
const menus = new Map(
  restaurants.map((r) => [
    r.id,
    dishes.filter((d) => d.restaurant_id === r.id),
  ]),
);
function allowed(d, type) {
  return (
    type === "nonveg" ||
    (type === "eggetarian"
      ? d.veg_type !== "nonveg"
      : d.veg_type === "veg" && (type !== "jain" || d.jain_friendly))
  );
}
function execute(uid, name, a) {
  const u = user(uid),
    p = JSON.parse(u.profile),
    old = JSON.parse(u.cart);
  const local = restaurants.filter((r) => r.city === p.city && r.is_open);
  const [lat, lng] = p.lat == null ? cities[p.city] : [p.lat, p.lng];
  const travel = (r) =>
    Math.ceil(
      111.2 *
        Math.hypot(
          r.lat - lat,
          (r.lng - lng) * Math.cos((lat * Math.PI) / 180),
        ) *
        3,
    );
  const safe = (d) =>
    allowed(d, p.diet) && !d.allergens.some((x) => p.allergens.includes(x));
  const menu = (r) =>
    menus
      .get(r.id)
      .map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel(r) }))
      .filter(
        (d) =>
          safe(d) &&
          (!a.veg || d.veg_type === "veg") &&
          allowed(d, a.diet || "nonveg") &&
          !d.allergens.some((x) => a.exclude_allergens?.includes(x)) &&
          d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
          d.eta_minutes <= (a.max_eta ?? Infinity),
      );
  const find = (id) => {
    const r = local.find((r) => r.id === id);
    check(r, "Restaurant closed or outside delivery area");
    return r;
  };
  if (name === "search_restaurants") {
    return {
      restaurants: local
        .flatMap((r) => {
          if (
            r.rating < (a.min_rating || 0) ||
            !r.cuisine.toLowerCase().includes(a.cuisine?.toLowerCase() || "")
          )
            return [];
          const list = menu(r).filter((d) =>
            (r.name + " " + r.cuisine + " " + d.name)
              .toLowerCase()
              .includes(a.query?.toLowerCase() || ""),
          );
          return list.length
            ? [
                restaurant.parse({
                  ...r,
                  travel_minutes: travel(r),
                  min_price: Math.min(...list.map((d) => d.price)),
                  min_eta: Math.min(...list.map((d) => d.eta_minutes)),
                }),
              ]
            : [];
        })
        .sort((a, b) => b.rating - a.rating),
    };
  }
  if (name === "get_menu")
    return {
      dishes: menu(find(a.restaurant_id)).filter(
        (d) => d.rating >= (a.min_rating || 0),
      ),
    };
  function status(row) {
    check(row, "Order not found");
    const stage = Math.min(
      4,
      Math.max(0, Math.floor((Date.now() - row.created) / stepMs)),
    );
    return {
      ...JSON.parse(row.summary),
      order_id: row.id,
      status: row.cancelled ? "CANCELLED" : order.status.options[stage],
    };
  }
  if (a.order_id !== undefined) {
    const row = sql("SELECT * FROM orders WHERE id=? AND uid=?").get(
      a.order_id,
      uid,
    );
    const info = status(row);
    if (name === "cancel_order") {
      check(
        ["PLACED", "ACCEPTED"].includes(info.status),
        "Cancellation window closed",
      );
      sql("UPDATE orders SET cancelled=1 WHERE id=? AND uid=?").run(
        row.id,
        uid,
      );
      info.status = "CANCELLED";
    }
    return info;
  }
  const lines =
    name === "set_cart" ? a.items : name === "add_to_cart" ? [...old, a] : old;
  const quantities = new Map();
  for (const l of lines)
    quantities.set(l.dish_id, (quantities.get(l.dish_id) || 0) + l.quantity);
  const items = Array.from(quantities, ([id, quantity]) => {
    const d = byId.get(id);
    check(
      d && safe(d) && quantity <= 100,
      "Unknown dish, unsafe choice or invalid quantity",
    );
    return {
      ...d,
      quantity,
      eta_minutes: d.prep_minutes + travel(find(d.restaurant_id)),
    };
  });
  check(
    items.every((d) => d.restaurant_id === items[0].restaurant_id),
    "Choose one restaurant per order",
  );
  const total = items.reduce((s, d) => s + d.quantity * d.price, 0);
  check(total <= p.budget, "Over profile budget of ₹" + p.budget);
  const summary = {
    items,
    total,
    budget: p.budget,
    eta_minutes: Math.max(0, ...items.map((d) => d.eta_minutes)),
  };
  if (lines !== old)
    sql("UPDATE users SET cart=?,ticket=NULL WHERE id=?").run(
      JSON.stringify(
        items.map((d) => ({ dish_id: d.id, quantity: d.quantity })),
      ),
      uid,
    );
  if (name === "preview_order" || name === "place_order") {
    check(total, "Cart is empty");
    if (name === "preview_order") {
      const ticket = {
        confirmation_id: uuid(),
        expires_at:
          Date.now() +
          (process.env.DB === ":memory:" &&
          process.env.TWIGGY_TEST_EXPIRY === "1"
            ? 100
            : 300000),
        requires_second_confirmation: total > 2000,
      };
      sql("UPDATE users SET ticket=? WHERE id=?").run(
        JSON.stringify(ticket),
        uid,
      );
      return { ...summary, ...ticket };
    }
    const t = JSON.parse(u.ticket);
    check(
      t && t.confirmation_id === a.confirmation_id && Date.now() < t.expires_at,
      "Preview expired or invalid",
    );
    check(total <= 2000 || a.second_confirmation, "Confirm again above ₹2000");
    const id = uuid();
    db.exec("BEGIN IMMEDIATE");
    try {
      check(
        sql(
          "UPDATE users SET ticket=NULL,cart='[]' WHERE id=? AND ticket=?",
        ).run(uid, u.ticket).changes,
        "Already used",
      );
      sql("INSERT INTO orders VALUES(?,?,?,?,0)").run(
        id,
        uid,
        Date.now(),
        JSON.stringify(summary),
      );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { ...summary, order_id: id, status: "PLACED" };
  }
  return summary;
}
function run(uid, name, args) {
  check(Object.hasOwn(specs, name), "Unknown tool");
  const [, input, output] = specs[name];
  return z
    .object(output)
    .parse(execute(uid, name, z.object(input).strict().parse(args)));
}
installLive({ app, db, sql, user, run, hash, check, restaurants });
app.post("/api/tools/:name", (req, res) =>
  res.json(run(req.uid, req.params.name, req.body)),
);
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(
    specs,
  )) {
    server.registerTool(
      name,
      { description, inputSchema, outputSchema },
      async (args) => {
        const result = run(req.uid, name, args);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      },
    );
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (req, res) => res.sendStatus(405));
const active = new Set();
app.post("/api/chat", async (req, res) => {
  const message = z.string().trim().min(1).max(500).parse(req.body.message);
  if (active.has(req.uid))
    return res.status(409).json({ error: "Wait for your previous request." });
  active.add(req.uid);
  res.set("Content-Type", "application/x-ndjson");
  const send = (data) => res.write(JSON.stringify(data) + "\n");
  try {
    const answer = await reply(
      req.sessionKey,
      message,
      (tool, args = {}) => {
        send({ tool, args: tool === "place_order" ? {} : args });
        return run(req.uid, tool, args);
      },
      JSON.parse(user(req.uid).profile),
      send,
      req.body.waitForModel === true,
      memory(req.uid),
      req.body.language,
    );
    send(answer);
  } catch (e) {
    send({ text: e.message });
  }
  active.delete(req.uid);
  res.end();
});
app.use((err, req, res, next) =>
  res.status(err.type === "entity.too.large" ? 413 : 400).json({
    error:
      err instanceof z.ZodError
        ? "Invalid fields: " +
          err.issues.map((i) => i.path.join(".")).join(", ")
        : err.code || err.type || err instanceof TypeError
          ? "Request failed"
          : err.message,
  }),
);
app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("Twiggy ready"),
);
