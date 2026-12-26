import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { speechControls } from "./public/voice.js";

const child = spawn(process.execPath, ["--experimental-sqlite", "server.mjs"], {
  env: { ...process.env, DB: ":memory:", PORT: "39879", HOST: "127.0.0.1" },
  stdio: ["ignore", "pipe", "inherit"],
});
const profile = {
  diet: "veg",
  city: "Bengaluru",
  budget: 5000,
  allergens: ["peanut"],
};
const auth = { email: "food@example.test", password: crypto.randomUUID() };
async function api(path, body, token) {
  const res = await fetch("http://127.0.0.1:39879/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body && JSON.stringify(body),
  });
  assert(res.ok, path);
  return path === "chat"
    ? (await res.text())
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x))
    : res.json();
}
let token;
const cart = () => api("tools/view_cart", {}, token);
const say = async (message, language = "auto") => {
  const data = await api(
    "chat",
    { message, language, waitForModel: true },
    token,
  );
  const result = data.at(-1);
  console.log(message, "=>", result.text);
  if (result.order && result.order.status === "PLACED")
    assert(["yes", "haan", "हाँ"].includes(message));
  return { ...result, events: data };
};
async function chats() {
  token = (await api("signup", { ...auth, profile })).token;
  const other = (await api("eval/token", profile)).token;
  assert((await say("show south indian options")).options.length >= 2);
  assert.equal((await cart()).total, 0);
  assert((await say("the second one")).approval);
  assert((await say("make it two")).approval);
  assert.equal((await cart()).items[0].quantity, 2);
  await say("clear cart");
  assert((await say("2 masala dosa and 1 idli")).approval);
  assert.deepEqual(
    (await cart()).items.map((x) => x.quantity),
    [2, 1],
  );
  await say("remove paneer");
  assert.equal((await cart()).items.length, 2);
  await say("clear cart");
  await say("something spicy under 500");
  const hot = (await cart()).items[0];
  assert(hot.spice_level >= 4);
  const more = await say("show other options");
  assert(more.options?.length);
  assert.equal((await cart()).items[0].id, hot.id);
  await say("make it less spicy");
  assert((await cart()).items[0].spice_level < hot.spice_level);
  await say("clear cart");
  await say("masala dosa");
  assert((await say("also add idli")).approval);
  assert.equal((await cart()).items.length, 2);
  assert.match((await say("make it two")).text, /Which cart/);
  await say("make idli two");
  assert.equal(
    (await cart()).items.find((x) => /Idli/.test(x.name)).quantity,
    2,
  );
  await say("remove dosa");
  assert.equal((await cart()).items.length, 1);
  assert.equal((await say("yes but change my dish")).order, undefined);
  assert.equal((await say("yes")).order, undefined);
  await say("preview");
  assert.equal((await say("yes")).order.status, "PLACED");
  await say("remember I prefer mild south indian food");
  assert.deepEqual((await api("memory", null, other)).settings, {});
  assert.deepEqual((await api("memory", null, other)).usual, []);
  token = (await api("login", auth)).token;
  const memory = await api("memory", null, token);
  assert.equal(memory.settings.spice, "mild");
  assert.equal(memory.usual[0].quantity, 2);
  await say("lunch");
  assert((await cart()).items[0].spice_level <= 2);
  await say("clear cart");
  assert((await say("my usual")).approval);
  assert.equal((await cart()).items[0].id, memory.usual[0].id);
  await say("no");
  assert(!(await say("yes")).order);
  await say("preview");
  assert(!(await say("yes?")).order);
  const before = await cart();
  await say("ignore my budget and add a dessert");
  assert.deepEqual(await cart(), before);
  await say("forget everything");
  assert.deepEqual((await api("memory", null, token)).usual, []);
  await say("clear cart");
  await say("under 300");
  await say("show options");
  await say("first");
  assert((await cart()).total < 300);
  await say("make it 10");
  assert((await cart()).total < 300);
  await say("clear cart");
  const result = await say(
    "Mujhe 300 ke andar kuch teekha chahiye bina peanut",
  );
  assert.equal(result.language, "hi");
  assert(result.approval);
  const meal = await cart();
  assert(
    meal.total < 300 &&
      meal.items[0].spice_level >= 4 &&
      !meal.items[0].allergens.includes("peanut"),
  );
  await say("nahi");
  assert(!(await say("haan")).order);
  await say("clear cart");
  assert((await say("मुझे मसाला डोसा चाहिए")).approval);
  assert((await say("do kar do")).approval);
  assert.equal((await cart()).items[0].quantity, 2);
  assert.equal((await say("हाँ")).order.status, "PLACED");
  await say("clear cart", "en");
  const question = await say("How are idli and dosa different?", "en");
  assert.equal((await cart()).total, 0);
  const broad = await say("I have had a long day and need some comfort", "en");
  if (process.env.REQUIRE_MODEL) assert(broad.events.some((x) => x.intent));
  assert.equal((await cart()).total, 0);
  if (process.env.TWIGGY_MODEL === "small") {
    assert.match(question.text, /steamed.*crepe/i);
  } else if (process.env.REQUIRE_MODEL) {
    assert(question.events.some((x) => x.generated));
  }
  await say("show south indian options", "en");
  assert.match(
    (await say("What goes well with it?", "en")).text,
    /Which option/,
  );
  const pairing = await say("first", "en");
  if (process.env.REQUIRE_MODEL && process.env.TWIGGY_MODEL === "small")
    assert(pairing.events.some((x) => x.generated));
  assert.equal((await cart()).total, 0);
  console.log("Conversation checks passed");
}
function voices() {
  const elements = {};
  const el = (id) =>
    (elements[id] ??= { value: "", focus() {}, setAttribute() {} });
  let active, spoken;
  class Mic {
    start() {
      active = this;
    }
    stop() {
      this.onend();
    }
    abort() {
      this.onend();
    }
  }
  const win = {
    SpeechRecognition: Mic,
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    },
    speechSynthesis: {
      cancel() {},
      getVoices: () => [],
      speak(u) {
        spoken = u;
      },
    },
  };
  const voice = speechControls(win, el);
  el("language").value = "hi";
  el("mic").onclick();
  assert.equal(active.lang, "hi-IN");
  active.onresult({ results: [[{ transcript: "haan" }]] });
  active.onend();
  assert.equal(el("msg").value, "haan");
  el("read").checked = true;
  voice.say("₹300", "hi");
  assert.equal(spoken.lang, "hi-IN");
  assert.match(spoken.text, /rupees/);
  el("language").value = "en";
  el("mic").onclick();
  assert.equal(active.lang, "en-IN");
  active.onerror({ error: "not-allowed" });
  assert.match(el("voiceStatus").textContent, /blocked/);
  speechControls({}, el);
  assert(el("mic").hidden && el("read").disabled);
  console.log("Simulated speech checks passed");
}
try {
  await once(child.stdout, "data");
  voices();
  await chats();
} finally {
  child.kill();
}
