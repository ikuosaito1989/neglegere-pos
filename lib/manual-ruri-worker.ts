import * as ort from "onnxruntime-web/wasm";
import { Tokenizer } from "@huggingface/tokenizers";
import { assetUrl, RURI_ASSETS, RURI_CACHE, RURI_MAX_LENGTH,verifyRuriBytes } from "./manual-ruri-model";
import index from "../public/manual-content/ruri-index.json";
import { RuriError } from "./manual-ruri-error";

const port = self as unknown as DedicatedWorkerGlobalScope;
type Command = { id: number; operation: "load"; download: boolean; assets?:ArrayBuffer[] } | { id: number; operation: "search"; query: string } | {id:number;operation:"embed";texts:string[];document:boolean};
let tokenizer: Tokenizer | undefined, session: ort.InferenceSession | undefined, busy = false;
function send(id: number, kind: string, data: object = {}) { port.postMessage({ id, kind, ...data }); }
async function loadFile(asset: typeof RURI_ASSETS[number], download: boolean, id: number) {
  let cache:Cache;try{cache=await caches.open(RURI_CACHE);}catch{throw new RuriError("storage");}
  const url = assetUrl(asset.url);
  let response:Response|undefined;try{response=await cache.match(url);}catch{throw new RuriError("storage");}
  if (!response && download) {
    try{response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });}catch{throw new RuriError(asset.id==="runtime"?"runtime":"download");}
    if (!response.ok || !response.body) throw new RuriError(asset.id==="runtime"?"runtime":"download");
    // Only fixed public model assets are downloaded. Never cache a query or result.
    const value = await response.arrayBuffer();
    await verifyRuriBytes(value,asset);
    try{await cache.put(url, new Response(value, { headers: { "Content-Type": response.headers.get("Content-Type") || "application/octet-stream" } }));}catch{throw new RuriError("storage");}
    send(id, "progress", { file: asset.id });
    return value;
  }
  if (!response) throw new RuriError("offline-cache");
  const value = await response.arrayBuffer();
  await verifyRuriBytes(value,asset);
  send(id, "progress", { file: asset.id });
  return value;
}
async function embed(text: string,document=false) {
  if (!tokenizer || !session) throw Error("not-ready");
  const e = tokenizer.encode((document?"検索文書: ":"検索クエリ: ") + text);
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
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      // iOS supplies verified transferable bytes from the page. Never call
      // CacheStorage/fetch/location-relative APIs from its blob worker.
      let inputs:ArrayBuffer[];
      if(m.assets!==undefined){
        if(!Array.isArray(m.assets)||m.assets.length!==RURI_ASSETS.length||RURI_ASSETS.some((asset,i)=>!(m.assets![i] instanceof ArrayBuffer)||m.assets![i].byteLength!==asset.bytes))
          throw new RuriError("integrity");
        inputs=m.assets;
      }else{
        inputs=[];
        for(const i of [3,1,2,0])inputs[i]=await loadFile(RURI_ASSETS[i],m.download,m.id);
      }
      const [modelBytes,tokenBytes,configBytes,runtimeBytes]=inputs;
      send(m.id,"initializing");
      ort.env.wasm.wasmBinary=runtimeBytes;
      tokenizer=new Tokenizer(JSON.parse(new TextDecoder().decode(tokenBytes)),JSON.parse(new TextDecoder().decode(configBytes)));
      session=await ort.InferenceSession.create(new Uint8Array(modelBytes),{executionProviders:["wasm"],graphOptimizationLevel:"all"});
      if (m.download) await embed("商品登録");
      send(m.id, "ready");
    } else if(m.operation==="embed"){
      if(!Array.isArray(m.texts)||m.texts.length<1||m.texts.length>4||m.texts.some(t=>typeof t!=="string"||!t.trim()||Array.from(t).length>RURI_MAX_LENGTH))throw Error("length");
      const vectors: number[][]=[];
      for(const text of m.texts)vectors.push(await embed(text,m.document));
      send(m.id,"result",{vectors});
    } else {
      if (!m.query.trim() || Array.from(m.query).length > RURI_MAX_LENGTH) throw Error("length");
      const v = await embed(m.query);
      const results = index.rows.map(({ id, vector }) => ({
        id, score: vector.reduce((sum, x, j) => sum + x * v[j], 0),
      })).sort((a, b) => b.score - a.score);
      const matches = results[0]?.score >= 0.82 ? results.slice(0, 5).map((a) => a.id) : [];
      send(m.id, "result", { results: matches, scores: results.slice(0, matches.length).map(a=>a.score) });
    }
  } catch(error) {
    const code=error instanceof RuriError?error.reason:"initialization";
    send(m.id, "error",{code});
  } finally { busy = false; }
};
