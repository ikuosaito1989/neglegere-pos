import * as ort from "onnxruntime-web/wasm";
import { Tokenizer } from "@huggingface/tokenizers";
import { assetUrl, RURI_ASSETS, RURI_CACHE, RURI_MAX_LENGTH } from "./manual-ruri-model";
import index from "../public/manual-content/ruri-index.json";

const port = self as unknown as DedicatedWorkerGlobalScope;
type Command = { id: number; operation: "load"; download: boolean } | { id: number; operation: "search"; query: string };
let tokenizer: Tokenizer | undefined, session: ort.InferenceSession | undefined, busy = false;
function send(id: number, kind: string, data: object = {}) { port.postMessage({ id, kind, ...data }); }
async function loadFile(asset: typeof RURI_ASSETS[number], download: boolean, id: number) {
  const cache = await caches.open(RURI_CACHE);
  const url = assetUrl(asset.url);
  let response = await cache.match(url);
  if (!response && download) {
    response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok || !response.body) throw Error("download");
    // Download is user-initiated. Cache the exact bytes, not a query or result.
    const value = await response.arrayBuffer();
    if (asset.bytes && value.byteLength !== asset.bytes) throw Error("size");
    await cache.put(url, new Response(value, { headers: { "Content-Type": response.headers.get("Content-Type") || "application/octet-stream" } }));
    send(id, "progress", { file: asset.id });
    return value;
  }
  if (!response) throw Error("offline-cache");
  const value = await response.arrayBuffer();
  if (asset.bytes && value.byteLength !== asset.bytes) throw Error("size");
  send(id, "progress", { file: asset.id });
  return value;
}
async function embed(text: string) {
  if (!tokenizer || !session) throw Error("not-ready");
  const e = tokenizer.encode("検索クエリ: " + text);
  const ids = e.ids.slice(0, 256), mask = e.attention_mask.slice(0, 256);
  const shape = [1, ids.length];
  const input = new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), shape);
  const attention = new ort.Tensor("int64", BigInt64Array.from(mask.map(BigInt)), shape);
  const output = await session.run({ input_ids: input, attention_mask: attention });
  const tensor = output.last_hidden_state;
  if (!tensor || tensor.dims[2] !== 256) throw Error("output");
  const data = tensor.data as Float32Array, vector = new Float64Array(256);
  for (let i = 0; i < ids.length; i++) if (mask[i]) for (let j = 0; j < 256; j++) vector[j] += data[i * 256 + j];
  const norm = Math.hypot(...vector);
  if (!norm || !Number.isFinite(norm)) throw Error("norm");
  return Array.from(vector, (x) => x / norm);
}
port.onmessage = async (event: MessageEvent<Command>) => {
  const m = event.data;
  if (busy) { send(m.id, "error"); return; }
  busy = true;
  try {
    if (m.operation === "load") {
      const [model, token, config, runtime] = RURI_ASSETS;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmBinary = await loadFile(runtime, m.download, m.id);
      tokenizer = new Tokenizer(JSON.parse(new TextDecoder().decode(await loadFile(token, m.download, m.id))),
        JSON.parse(new TextDecoder().decode(await loadFile(config, m.download, m.id))));
      session = await ort.InferenceSession.create(new Uint8Array(await loadFile(model, m.download, m.id)), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      if (m.download) await embed("商品登録");
      send(m.id, "ready");
    } else {
      if (!m.query.trim() || Array.from(m.query).length > RURI_MAX_LENGTH) throw Error("length");
      const v = await embed(m.query);
      const results = index.rows.map(({ id, vector }) => ({
        id, score: vector.reduce((sum, x, j) => sum + x * v[j], 0),
      })).sort((a, b) => b.score - a.score);
      const matches = results[0]?.score >= 0.82 ? results.slice(0, 5).map((a) => a.id) : [];
      send(m.id, "result", { results: matches, scores: results.slice(0, matches.length).map(a=>a.score) });
    }
  } catch (error) {
    if (m.operation === "load") console.warn("Manual search initialization failed", error instanceof Error ? error.message : "unknown");
    send(m.id, "error");
  } finally { busy = false; }
};
