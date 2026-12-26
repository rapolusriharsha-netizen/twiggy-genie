import { speechControls } from "./voice.js";
import { subscribe, groups } from "./live.js";
const $ = (id) => document.getElementById(id);
const speech = speechControls(window, $);
let token = sessionStorage.token,
  order;
async function api(path, body) {
  const r = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => ({}))).error || "Please check your login.",
    );
  return path === "chat"
    ? r.body.pipeThrough(new TextDecoderStream())
    : r.json();
}
async function refresh() {
  const memory = await api("memory");
  $("prefsText").textContent =
    Object.values(memory.settings).join(" · ") ||
    "Tell Genie what cuisine or spice level to remember.";
  $("usual").textContent = memory.usual.length
    ? "Last order · " +
      memory.usual.map((d) => d.quantity + " × " + d.name).join(", ")
    : "";
  $("forget").hidden =
    !memory.usual.length && !Object.keys(memory.settings).length;
  const c = await api("tools/view_cart", {});
  $("count").textContent = c.items.reduce((n, i) => n + i.quantity, 0);
  $("cartTools").hidden = !c.items.length;
  $("basket").replaceChildren();
  for (const i of c.items) {
    const p = document.createElement("p");
    const name = document.createElement("span"),
      price = document.createElement("strong"),
      note = document.createElement("small");
    name.textContent = i.quantity + " × " + i.name;
    price.textContent = "₹" + i.price * i.quantity;
    note.textContent =
      "Spice " +
      i.spice_level +
      "/5 · " +
      (i.allergens.length
        ? "Contains " + i.allergens.join(", ").replaceAll("_", " ")
        : "No listed allergens");
    p.append(name, price, note);
    $("basket").append(p);
  }
  const h = document.createElement("h2");
  h.textContent = c.total ? "₹" + c.total : "Ready when you are";
  const meter = document.createElement("progress");
  meter.max = c.budget;
  meter.value = c.total;
  meter.setAttribute("aria-label", "Budget used");
  $("basket").append(
    h,
    meter,
    "₹" +
      (c.budget - c.total) +
      " left of ₹" +
      c.budget +
      (c.total ? " · " + c.eta_minutes + " min ETA" : ""),
  );
}
async function init() {
  if (token)
    try {
      const p = await api("profile");
      $("locationLabel").textContent =
        p.city +
        " · " +
        p.diet +
        " · " +
        (p.allergens.join(", ") || "No reported allergies");
      $("account").textContent = "Sign out";
      await refresh();
      $("landing").hidden = true;
      $("workspace").hidden = false;
      groups({ api, token, show, refresh, send });
      api("meal")
        .then(({ label }) => {
          $("meal").textContent = label + " picks · based on India time ↗";
          $("meal").hidden = false;
          $("meal").onclick = () => send("Show recommendations for right now");
        })
        .catch(() => {});
      api("orders/active")
        .then((rows) => rows.forEach(({ id }) => watchOrder(id)))
        .catch(() =>
          show("Couldn’t restore tracking. Ask Genie to track your order."),
        );
      return;
    } catch {
      token = null;
      sessionStorage.removeItem("token");
    }
}
function openAuth(mode) {
  $("error").textContent = "";
  $("title").textContent = $("submit").textContent =
    mode === "signup" ? "Create account" : "Sign in";
  $("prefs").hidden = $("prefs").disabled = mode === "login";
  $("submit").value = mode;
  $("auth").showModal();
}
$("signup").onclick = () => openAuth("signup");
$("close").onclick = () => $("auth").close();
$("demo").onclick = async () => {
  $("demo").disabled = true;
  try {
    token = sessionStorage.token = (
      await api("eval/token", {
        city: "Bengaluru",
        diet: "veg",
        budget: 500,
        allergens: [],
      })
    ).token;
    await init();
  } catch (e) {
    $("issue").textContent = e.message;
  } finally {
    $("demo").disabled = false;
  }
};
$("account").onclick = async () => {
  if (!token) return openAuth("login");
  try {
    await api("logout", {});
  } catch {
    alert(
      "Could not verify server sign-out. This tab will forget the session.",
    );
  }
  sessionStorage.removeItem("token");
  delete sessionStorage.invite;
  delete sessionStorage.party;
  delete sessionStorage.inviteRoom;
  location.reload();
};
$("credentials").onsubmit = async (e) => {
  e.preventDefault();
  const { email, password, ...profile } = Object.fromEntries(
    new FormData(e.target),
  );
  profile.allergens = (profile.allergens || "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  profile.budget = Number(profile.budget);
  try {
    token = sessionStorage.token = (
      await api(e.submitter.value, { email, password, profile })
    ).token;
    $("auth").close();
    init();
  } catch (err) {
    $("error").textContent = err.message;
  }
};
function show(text, me = false, language = "en") {
  const el = document.createElement("article");
  el.textContent = text;
  if (me) el.className = "me";
  else if (!$("read").disabled) {
    const play = document.createElement("button");
    play.className = "listen";
    play.textContent = "Listen";
    play.onclick = () => speech.say(text, language, true);
    el.append(play);
  }
  $("thread").append(el);
  $("thread").scrollTop = $("thread").scrollHeight;
}
const watching = new Set(),
  seen = new Map();
const labels = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "In the kitchen",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
function onStatus(o) {
  const id = o.order_id;
  const last = seen.get(id);
  const ended = ["CANCELLED", "DELIVERED"].includes(o.status);
  if (last !== o.status && !["CANCELLED", "DELIVERED"].includes(last)) {
    seen.set(id, o.status);
    const text = "Order " + id.slice(0, 6) + " · " + labels[o.status];
    if (order === id) {
      $("tracking").textContent = text;
      $("progress").hidden = o.status === "CANCELLED";
      $("progress").value = Object.keys(labels).indexOf(o.status) + 1;
      $("cancel").hidden = !["PLACED", "ACCEPTED"].includes(o.status);
    }
    show(text);
    if (o.status === "CANCELLED") refresh().catch(() => {});
  }
  if (ended) watching.delete(id);
  return ended;
}
function watchOrder(id) {
  order = id;
  if (watching.has(id)) return;
  watching.add(id);
  subscribe("orders/" + id + "/events", token, onStatus, () => {
    watching.delete(id);
    show("Tracking unavailable. Sign in again to reconnect.");
  });
}
function track(o) {
  order = o.order_id;
  if (!onStatus(o)) watchOrder(order);
}
$("cancel").onclick = async () => {
  try {
    track(await api("tools/cancel_order", { order_id: order }));
    await refresh();
  } catch (e) {
    show(e.message);
  }
};
let busy = false;
async function send(message) {
  if (busy || !message.trim()) return;
  speech.stop();
  busy = true;
  $("replies").replaceChildren();
  $("workspace").classList.add("talking");
  $("msg").placeholder = "Checking the menus…";
  $("chat").querySelector(".go").disabled = true;
  show(message, true);
  const trace = document.createElement("details"),
    summary = document.createElement("summary"),
    pre = document.createElement("pre");
  trace.append(summary, pre);
  $("thread").append(trace);
  let buffer = "",
    count = 0;
  try {
    $("engine").textContent = "Searching menus…";
    const reader = (
      await api("chat", {
        message,
        language: $("language").value,
        waitForModel: $("wait").checked,
      })
    ).getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const l of lines) {
        const d = JSON.parse(l);
        if (d.model) {
          pre.textContent +=
            d.model +
            " · " +
            (d.selected || d.intent || (d.generated ? "reply" : "fallback")) +
            "\n";
          $("engine").textContent = d.model;
        }
        if (d.tool) {
          summary.textContent =
            ++count + (count === 1 ? " tool call" : " tool calls");
          pre.textContent += d.tool + " " + JSON.stringify(d.args) + "\n";
        }
        if (d.text) {
          show(d.text, false, d.language);
          const actions =
            d.options?.map((_, i) => ["Option " + (i + 1), String(i + 1)]) ||
            (d.approval || d.offer
              ? [
                  [
                    d.offer
                      ? "Preview alternative"
                      : d.language === "hi"
                        ? "Haan, confirm"
                        : "Yes, confirm",
                    d.language === "hi" ? "haan" : "yes",
                  ],
                  ["Not now", "no"],
                ]
              : []);
          for (const [label, message] of actions) {
            const b = document.createElement("button");
            b.textContent = label;
            b.onclick = () => send(message);
            $("replies").append(b);
          }
          speech.say(d.text, d.language);
        }
        if (d.order) track(d.order);
      }
    }
    await refresh();
  } catch (e) {
    show(e.message);
  } finally {
    busy = false;
    if ($("engine").textContent === "Searching menus…")
      $("engine").textContent = "";
    $("msg").placeholder = "Tell Genie what you’d like…";
    $("chat").querySelector(".go").disabled = false;
  }
}
$("chat").onsubmit = (e) => {
  e.preventDefault();
  if (busy) return;
  send($("msg").value);
  $("msg").value = "";
};
document
  .querySelectorAll("nav button")
  .forEach((b) => (b.onclick = () => send(b.textContent)));
$("forget").onclick = () => {
  if (
    confirm(
      "Forget saved preferences and ignore earlier orders for recommendations? Your order records will remain.",
    )
  )
    send("forget everything");
};
$("language").onchange = () => speech.stop();
window.addEventListener("pagehide", () => speech.stop());
if (location.hash.startsWith("#join="))
  $("issue").textContent =
    "Group invitation · Sign in or try the demo to review this invitation.";
init();
