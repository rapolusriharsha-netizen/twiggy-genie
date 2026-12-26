import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
const file = resolve("models/qwen.gguf");
let runtime;
let busy = false;
async function load() {
  const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
  const llama = await getLlama({ gpu: false });
  const model = await llama.loadModel({ modelPath: file });
  const context = await model.createContext({ contextSize: 512, threads: 1 });
  return { llama, context, LlamaChatSession };
}
// Only prevalidated dish identifiers can be selected. No checkout capability.
async function select(message, list) {
  const { llama, context, LlamaChatSession } = await (runtime ??= load());
  const grammar = await llama.createGrammar({
    grammar: "root ::= [1-" + list.length + "]",
  });
  const session = new LlamaChatSession({
    contextSequence: context.getSequence(),
    systemPrompt: "Pick the best dish. Answer with its number.",
  });
  try {
    const menu = list
      .map((d, i) => i + 1 + " " + d.name + " ₹" + d.price)
      .join("\n");
    const raw = await session.prompt(message.slice(0, 120) + "\n" + menu, {
      grammar,
      temperature: 0,
      maxTokens: 1,
    });
    const dish = list[Number(raw) - 1];
    if (!dish) throw Error("Invalid selection");
    return dish;
  } finally {
    session.dispose({ disposeSequence: true });
  }
}
export async function choose(message, list, emit, waitForModel) {
  if (list.length === 1) return list[0];
  if (
    !busy &&
    process.env.TWIGGY_MODEL !== "off" &&
    existsSync(file) &&
    statSync(file).size === 491400032
  ) {
    let timer;
    try {
      busy = true;
      const task = select(message, list.slice(0, 4)).finally(() => {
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
      if (dish) {
        emit({ model: "Qwen 2.5 · local", selected: dish.id });
        return dish;
      }
    } catch (err) {
      console.warn("Model unavailable:", err.message);
    } finally {
      clearTimeout(timer);
    }
  }
  emit({ model: "Rule-based ranking" });
  return list[0];
}
