import { speechControls } from "./voice.js";
const $ = (id) => document.getElementById(id);
const speech = speechControls(window, $);
let token = sessionStorage.token,
  timer,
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
  $("basket").replaceChildren();
  for (const i of c.items) {
    const p = document.createElement("p");
    p.textContent = i.quantity + " × " + i.name + " · ₹" + i.price * i.quantity;
    $("basket").append(p);
  }
  const h = document.createElement("h2");
  h.textContent = "₹" + c.total + " / ₹" + c.budget;
  $("basket").append(
    h,
    c.total ? c.eta_minutes + " min estimated" : "Your cart is empty.",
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
$("account").onclick = () => {
  if (!token) return openAuth("login");
  sessionStorage.removeItem("token");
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
function track(o) {
  order = o.order_id;
  clearInterval(timer);
  $("tracking").textContent = o.status.replaceAll("_", " ");
  $("cancel").hidden = !["PLACED", "ACCEPTED"].includes(o.status);
  if (!["CANCELLED", "DELIVERED"].includes(o.status))
    timer = setInterval(
      async () => track(await api("tools/track_order", { order_id: order })),
      5000,
    );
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
          summary.textContent = ++count + " tool calls";
          pre.textContent += d.tool + " " + JSON.stringify(d.args) + "\n";
        }
        if (d.text) {
          show(d.text, false, d.language);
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
init();
