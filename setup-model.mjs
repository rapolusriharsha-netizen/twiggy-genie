import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const small = process.env.TWIGGY_MODEL === "small";
const target = small ? "models/small.gguf" : "models/qwen.gguf";
const expected = small
  ? "2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d"
  : "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db";
const url = small
  ? "https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/09816acd5d99df7be770d85ea30822623dab342c/SmolLM2-135M-Instruct-Q4_K_M.gguf"
  : "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf";
async function verify(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw Error("Model checksum mismatch");
}
if (["small", "qwen"].includes(process.env.TWIGGY_MODEL)) {
  await mkdir("models", { recursive: true });
  if (existsSync(target)) await verify(target);
  else {
    const tmp = target + ".partial";
    try {
      execFileSync(
        "curl",
        ["-fsSL", "--retry", "1", "--max-time", "35", "-o", tmp, url],
        { stdio: "inherit" },
      );
      await verify(tmp);
      await rename(tmp, target);
    } catch (error) {
      if (!process.env.RENDER) throw error;
      console.warn("Model download unavailable, using deterministic fallback");
    } finally {
      await rm(tmp, { force: true });
    }
  }
  if (existsSync(target)) console.log("Verified", target);
}
