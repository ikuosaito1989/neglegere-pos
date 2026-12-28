// Run explicitly after changing the operation manual: node scripts/generate-ruri-index.mjs
// Uses the same pinned int8 model/tokenizer and WASM runtime as the browser.
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import * as ort from "onnxruntime-web/wasm";
import { Tokenizer } from "@huggingface/tokenizers";
const model = "https://huggingface.co/onnx-community/ruri-v3-30m-ONNX/resolve/1b41a27f31213fc55a9c4653c067770e39406408/onnx/model_int8.onnx";
const base = "https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/";
async function data(name, url) {
  if (process.env.RURI_MODEL_DIR) return fs.readFile(process.env.RURI_MODEL_DIR + "/" + name);
  const r = await fetch(url); if (!r.ok) throw Error("model download " + r.status);
  return Buffer.from(await r.arrayBuffer());
}
const bytes = await data("model.onnx", model);
if (createHash("sha256").update(bytes).digest("hex") !== "bd07545fa4eb8e7765939536944da1138a7e61441d81633adfa1faf218df6bb1") throw Error("model checksum");
const tokenizer = new Tokenizer(JSON.parse(await data("tokenizer.json", base + "tokenizer.json")), JSON.parse(await data("tokenizer_config.json", base + "tokenizer_config.json")));
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
async function embed(text) {
  const e = tokenizer.encode("検索文書: " + text), ids = e.ids.slice(0, 512), mask = e.attention_mask.slice(0, 512);
  const shape = [1, ids.length], input = new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), shape), attention = new ort.Tensor("int64", BigInt64Array.from(mask.map(BigInt)), shape);
  const { last_hidden_state } = await session.run({ input_ids: input, attention_mask: attention });
  const v = new Float64Array(256);
  for (let i=0;i<ids.length;i++) if(mask[i]) for(let j=0;j<256;j++) v[j]+=last_hidden_state.data[i*256+j];
  const norm=Math.hypot(...v);return Array.from(v,x=>x/norm);
}
const manual=await fs.readFile("public/manual-content/ja.json");
const rows=[];
for (const a of JSON.parse(manual).articles) {
  const title=await embed(a.title), short=await embed([a.title,a.purpose].join("。")), full=await embed([a.title,a.purpose,...a.steps,a.notice].join("。"));
  rows.push({id:a.id,vector:title.map((x,j)=>Number(((x+short[j]+full[j])/3).toFixed(6)))});
}
await fs.writeFile("public/manual-content/ruri-index.json", JSON.stringify({sourceSHA256:createHash("sha256").update(manual).digest("hex"),rows})+"\n");
await session.release();
