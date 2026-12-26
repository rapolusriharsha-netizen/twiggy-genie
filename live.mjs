import { z } from "zod";
import { randomUUID } from "node:crypto";
import { mealAt } from "./meals.mjs";

// Only the integration tests accelerate the clock.
export const stepMs =
  process.env.DB === ":memory:" && process.env.TWIGGY_FAST === "1"
    ? 450
    : 30000;

export function installLive({
  app,
  db,
  sql,
  user,
  run,
  hash,
  check,
  restaurants,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS parties(
  id TEXT PRIMARY KEY, invite TEXT UNIQUE NOT NULL, host TEXT REFERENCES users, restaurant TEXT NOT NULL,
  expires INTEGER NOT NULL, revision INTEGER DEFAULT 0, state TEXT DEFAULT 'open', original TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS members(
  party TEXT REFERENCES parties ON DELETE CASCADE, uid TEXT REFERENCES users, PRIMARY KEY(party,uid));
 CREATE TABLE IF NOT EXISTS picks(
  party TEXT, uid TEXT, dish TEXT, qty INTEGER NOT NULL, PRIMARY KEY(party,uid,dish),
  FOREIGN KEY(party,uid) REFERENCES members(party,uid) ON DELETE CASCADE);`);
  const get = (id) => sql("SELECT * FROM parties WHERE id=?").get(id);
  const members = (id) =>
    sql("SELECT uid FROM members WHERE party=? ORDER BY rowid")
      .all(id)
      .map((m) => m.uid);
  const picks = (id) =>
    sql("SELECT * FROM picks WHERE party=? ORDER BY rowid").all(id);
  const member = (id, uid) => {
    const room = get(id);
    check(room && members(id).includes(uid), "Group not found");
    return room;
  };
  const open = (r) =>
    check(
      r?.state === "open" && r.expires > Date.now(),
      "This invitation has expired or closed",
    );
  const atomic = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  function snapshot(room, uid) {
    const ids = members(room.id);
    const base = {
      id: room.id,
      host: room.host === uid,
      revision: room.revision,
      expires: room.expires,
      restaurant: restaurants.find((r) => r.id === room.restaurant).name,
      people: ids.length,
      state: room.expires <= Date.now() ? "expired" : room.state,
    };
    if (base.state !== "open") return base;
    // Only show dishes that satisfy every current participant's profile.
    let menu;
    for (const id of ids) {
      const choices = run(id, "get_menu", {
        restaurant_id: room.restaurant,
      }).dishes;
      menu = menu
        ? menu.filter((d) => choices.some((c) => c.id === d.id))
        : choices;
    }
    check(menu.length, "No common menu in this group");
    const spent = new Map();
    const counts = new Map();
    const lines = picks(room.id).map((line) => {
      const d = menu.find((d) => d.id === line.dish);
      check(
        d,
        "A selection conflicts with a member profile. Remove it or start a new group.",
      );
      const subtotal = d.price * line.qty;
      spent.set(line.uid, (spent.get(line.uid) || 0) + subtotal);
      counts.set(d.id, (counts.get(d.id) || 0) + line.qty);
      check(counts.get(d.id) <= 100, "Maximum 100 portions per dish");
      return {
        mine: line.uid === uid,
        by: line.uid === room.host ? "Host" : "Guest " + ids.indexOf(line.uid),
        dish_id: d.id,
        name: d.name,
        quantity: line.qty,
        subtotal,
      };
    });
    const total = lines.reduce((n, d) => n + d.subtotal, 0);
    const budget = (id) => JSON.parse(user(id).profile).budget;
    check(total <= budget(room.host), "Group total exceeds host budget");
    for (const [id, amount] of spent)
      check(amount <= budget(id), "Personal contribution exceeds budget");
    const available = Math.min(
      budget(room.host) - total,
      budget(uid) - (spent.get(uid) || 0),
    );
    return {
      ...base,
      lines,
      total,
      available,
      menu: menu.map(({ id, name, price, allergens, spice_level }) => ({
        id,
        name,
        price,
        allergens,
        spice_level,
      })),
    };
  }
  app.get("/api/meal", (_, res) => res.json({ label: mealAt().label }));
  app.post("/api/groups", (req, res) => {
    const restaurant = z.string().parse(req.body.restaurant_id);
    check(
      run(req.uid, "get_menu", { restaurant_id: restaurant }).dishes.length,
      "No eligible menu",
    );
    const invite = randomUUID() + randomUUID(),
      id = randomUUID();
    const data = atomic(() => {
      sql("DELETE FROM parties WHERE expires<=?").run(Date.now());
      check(
        sql("SELECT count(*) n FROM parties WHERE host=? AND state='open'").get(
          req.uid,
        ).n < 5,
        "Close an existing group first",
      );
      sql(
        "INSERT INTO parties(id,invite,host,restaurant,expires,original) VALUES(?,?,?,?,?,?)",
      ).run(
        id,
        hash(invite),
        req.uid,
        restaurant,
        Date.now() + 3600000,
        user(req.uid).cart,
      );
      sql("INSERT INTO members VALUES(?,?)").run(id, req.uid);
      return snapshot(get(id), req.uid);
    });
    res.json({ ...data, invite });
  });
  app.post("/api/groups/join", (req, res) => {
    const secret = z.string().length(72).parse(req.body.invite);
    res.json(
      atomic(() => {
        const room = sql("SELECT * FROM parties WHERE invite=?").get(
          hash(secret),
        );
        open(room);
        if (!members(room.id).includes(req.uid)) {
          check(members(room.id).length < 12, "Group is full");
          sql("INSERT INTO members VALUES(?,?)").run(room.id, req.uid);
          sql("UPDATE parties SET revision=revision+1 WHERE id=?").run(room.id);
        }
        return snapshot(get(room.id), req.uid);
      }),
    );
  });
  app.get("/api/groups/:id", (req, res) =>
    res.json(snapshot(member(req.params.id, req.uid), req.uid)),
  );
  app.post("/api/groups/:id/edit", (req, res) => {
    const a = z
      .object({
        dish_id: z.string(),
        delta: z.union([z.literal(1), z.literal(-1)]),
      })
      .strict()
      .parse(req.body);
    res.json(
      atomic(() => {
        const room = member(req.params.id, req.uid);
        open(room);
        const args = [room.id, req.uid, a.dish_id];
        if (a.delta === 1)
          sql(
            "INSERT INTO picks VALUES(?,?,?,1) ON CONFLICT(party,uid,dish) DO UPDATE SET qty=qty+1",
          ).run(...args);
        else {
          check(
            sql(
              "UPDATE picks SET qty=qty-1 WHERE party=? AND uid=? AND dish=?",
            ).run(...args).changes,
            "You can only remove your own items",
          );
          sql(
            "DELETE FROM picks WHERE party=? AND uid=? AND dish=? AND qty=0",
          ).run(...args);
        }
        sql("UPDATE parties SET revision=revision+1 WHERE id=?").run(room.id);
        return snapshot(get(room.id), req.uid);
      }),
    );
  });
  app.post("/api/groups/:id/:action", (req, res) => {
    res.json(
      atomic(() => {
        const r = member(req.params.id, req.uid);
        open(r);
        const action = z
          .enum(["close", "leave", "finish"])
          .parse(req.params.action);
        if (action === "leave") {
          check(r.host !== req.uid, "Host must close the group");
          sql("DELETE FROM members WHERE party=? AND uid=?").run(r.id, req.uid);
          sql("UPDATE parties SET revision=revision+1 WHERE id=?").run(r.id);
          return { state: "left" };
        }
        check(
          r.host === req.uid,
          "Only the host can finish or close the group",
        );
        if (action === "finish") {
          check(
            req.body.revision === r.revision,
            "Group changed. Review the latest basket.",
          );
          check(
            user(req.uid).cart === r.original,
            "Personal cart changed. Restore it or create a new group.",
          );
          const data = snapshot(r, req.uid);
          check(data.total > 0, "Group is empty");
          const quantities = new Map();
          for (const line of data.lines)
            quantities.set(
              line.dish_id,
              (quantities.get(line.dish_id) || 0) + line.quantity,
            );
          run(req.uid, "set_cart", {
            items: [...quantities].map(([dish_id, quantity]) => ({
              dish_id,
              quantity,
            })),
          });
        }
        sql("UPDATE parties SET state=?,revision=revision+1 WHERE id=?").run(
          action === "finish" ? "finalized" : "closed",
          r.id,
        );
        return snapshot(get(r.id), req.uid);
      }),
    );
  });
  // One bearer-authenticated stream per open order or visible group. Never put credentials in URLs.
  function stream(req, res, read) {
    const initial = read();
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    let last,
      heartbeat = Date.now();
    function push({ event, data, done }) {
      const json = JSON.stringify(data);
      if (last !== json) {
        last = json;
        res.write("event: " + event + "\ndata: " + json + "\n\n");
      } else if (Date.now() - heartbeat > 12000) {
        heartbeat = Date.now();
        res.write(": keepalive\n\n");
      }
      if (done) res.end();
    }
    const timer = setInterval(
      () => {
        try {
          if (
            !sql("SELECT 1 FROM sessions WHERE hash=? AND expires>?").get(
              req.sessionKey,
              Date.now(),
            )
          )
            return res.end();
          if (!res.writableNeedDrain) push(read());
        } catch {
          res.end();
        }
      },
      Math.min(stepMs / 5, process.env.DATABASE_URL ? 2500 : 750),
    );
    res.on("close", () => clearInterval(timer));
    push(initial);
  }
  app.get("/api/orders/active", (req, res) =>
    res.json(
      sql(
        "SELECT id FROM orders WHERE uid=? AND cancelled=0 AND created>? ORDER BY created",
      ).all(req.uid, Date.now() - 4 * stepMs),
    ),
  );
  app.get("/api/orders/:id/events", (req, res) =>
    stream(req, res, () => {
      const { order_id, status } = run(req.uid, "track_order", {
        order_id: req.params.id,
      });
      return {
        event: "order",
        data: { order_id, status },
        done: ["CANCELLED", "DELIVERED"].includes(status),
      };
    }),
  );
  app.get("/api/groups/:id/events", (req, res) =>
    stream(req, res, () => {
      const r = member(req.params.id, req.uid);
      const state = r.expires <= Date.now() ? "expired" : r.state;
      return {
        event: "group",
        data: { revision: r.revision, state },
        done: state !== "open",
      };
    }),
  );
}
