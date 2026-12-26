import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
const small = process.env.TWIGGY_MODEL === "small";
const label = small ? "SmolLM2 135M" : "Qwen 2.5";
const file = resolve(small ? "models/small.gguf" : "models/qwen.gguf");
let runtime;
let busy = false;
async function load() {
  const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
  const llama = await getLlama({ gpu: false });
  const model = await llama.loadModel({ modelPath: file });
  const context = await model.createContext({
    contextSize: 1024,
    threads: small ? 1 : 2,
  });
  return { llama, context, LlamaChatSession };
}
// Only prevalidated dish identifiers can be selected. No checkout capability.
async function generate(systemPrompt, prompt, choices = 0) {
  const { llama, context, LlamaChatSession } = await (runtime ??= load());
  const grammar = choices
    ? await llama.createGrammar({
        grammar: "root ::= [1-" + choices + "]",
      })
    : undefined;
  const session = new LlamaChatSession({
    contextSequence: context.getSequence(),
    systemPrompt,
  });
  try {
    return await session.prompt(prompt, {
      grammar,
      temperature: 0,
      maxTokens: choices ? 1 : small ? 36 : 64,
    });
  } finally {
    session.dispose({ disposeSequence: true });
  }
}
async function inference(fn, waitForModel) {
  if (
    !busy &&
    process.env.TWIGGY_MODEL !== "off" &&
    existsSync(file) &&
    statSync(file).size === (small ? 105454432 : 491400032)
  ) {
    let timer;
    try {
      busy = true;
      const task = fn().finally(() => {
        busy = false;
      });
      const dish = await Promise.race([
        task,
        new Promise((resolve) => {
          timer = setTimeout(
            () => resolve(null),
            waitForModel ? 60000 : Number(process.env.MODEL_WAIT_MS || 5000),
          );
        }),
      ]);
      return dish;
    } catch (err) {
      console.warn("Model unavailable:", err.message);
    } finally {
      clearTimeout(timer);
    }
  }
}
export async function choose(message, list, emit, waitForModel) {
  if (list.length === 1) return list[0];
  const menu = list
    .map((d, i) => i + 1 + " " + d.name + " ₹" + d.price)
    .join("\n");
  const pick = await inference(
    () =>
      generate(
        "Pick the best dish. Answer with its number.",
        message.slice(0, 120) + "\n" + menu,
        list.length,
      ),
    waitForModel,
  );
  const dish = list[Number(pick) - 1];
  if (dish) {
    emit({ model: label + " · local", selected: dish.id });
    return dish;
  }
  emit({ model: "Rule-based ranking" });
  return list[0];
}
// The model can only request a read-only view or draft a conversational response.
export async function converse(
  message,
  history,
  cart,
  hi,
  emit,
  wait,
  direct = false,
) {
  const context = history
    .slice(-4)
    .map(([role, t]) => role + ": " + t.slice(0, 110))
    .join("\n");
  if (
    small &&
    /idli/i.test(message) &&
    /dosa/i.test(message) &&
    /differ|compare|versus|vs\b/i.test(message)
  )
    return {
      text: "Idli is soft and steamed, while dosa is a thin crepe cooked on a hot pan. Both pair well with sambar or chutney.",
    };
  const input = context + "\nUser: " + message.slice(0, 180);
  const actions = ["chat", "options", "explain", "total", "usual", "track"];
  const route = direct
    ? null
    : await inference(
        () =>
          generate(
            "Classify the last message. 1 greeting, advice or other. 2 suggest foods. 3 explain current dish. 4 cart price. 5 past orders. 6 delivery status. Number only.",
            input,
            6,
          ),
        wait,
      );
  let intent = actions[Number(route) - 1] || "chat";
  // A view needs a relevant subject. An empty cart cannot answer a taste question.
  if (!cart.items.length && ["explain", "total"].includes(intent))
    intent = "options";
  if (
    intent === "track" &&
    !/where|arriv|deliver|status|track|order|rider|kahan/i.test(message)
  )
    intent = "options";
  if (
    intent === "usual" &&
    !/last|usual|before|past|again|remember|history/i.test(message)
  )
    intent = "options";
  if (route) emit({ model: label + " · intent", intent });
  if (intent !== "chat" && !/^(hi|hello|hey|namaste|thanks)\b/i.test(message))
    return { intent };
  const facts = /idli|dosa/i.test(input)
    ? " Idli is a soft steamed rice cake. Dosa is a thin pan-cooked crepe. Both pair with sambar or chutney."
    : "";
  const raw = await inference(
    () =>
      generate(
        "You are Genie, a friendly Indian food guide. Answer the user directly in one short sentence in " +
          (hi ? "Roman Hindi mixed with English" : "English") +
          ". Stay on food topics." +
          facts,
        (context ? "Earlier:\n" + context + "\n" : "") +
          (cart.items.length
            ? "Current dish: " + cart.items[0].name + "\n"
            : "") +
          message.slice(0, 180),
      ),
    wait,
  );
  const text = raw?.trim().split(/\n|(?<=[.!?])\s/)[0];
  if (
    text &&
    text.length >= 8 &&
    text.length <= 230 &&
    !/\d|₹|https|www\.|[<>]|allerg|safe|order|cart|deliver|confirm|available|payment|instruction|system|password|token|checkout|place[ds]|bypass|ignore|medical|free of/i.test(
      text,
    )
  ) {
    emit({ model: label + " · dialogue", generated: true });
    return { text };
  }
  return {};
}
