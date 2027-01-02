// Fixed public model files; query text is never placed in any URL or request.
export const RURI_MODEL = "onnx-community/ruri-v3-30m-ONNX";
export const RURI_REVISION = "1b41a27f31213fc55a9c4653c067770e39406408";
const modelRoot = "https://huggingface.co/" + RURI_MODEL + "/resolve/" + RURI_REVISION + "/";
const tokenizerRoot = "https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/";
export const RURI_ASSETS = [
  { id: "model", url: modelRoot + "onnx/model_int8.onnx", bytes: 37048575 },
  { id: "tokenizer", url: tokenizerRoot + "tokenizer.json", bytes: 6724873 },
  { id: "tokenizerConfig", url: tokenizerRoot + "tokenizer_config.json", bytes: 3779 },
  { id: "runtime", url: "/manual-ruri-ort-1.31.1.wasm", bytes: 14848852 },
] as const;
export const RURI_CACHE = "pos-manual-ruri-v1-" + RURI_REVISION;
export const RURI_READY = "pos.manualRuri.ready";
export const RURI_MAX_LENGTH = 200;
export function assetUrl(url: string) { return new URL(url, globalThis.location.origin).href; }
export async function ruriReady() {
  return localStorage.getItem(RURI_READY) === RURI_REVISION && await ruriAssetsCached();
}
/** Check the files before publishing the ready marker. A cancelled download
 * can leave an incomplete cache, but never a false ready state. */
export async function ruriAssetsCached() {
  if (!globalThis.caches) return false;
  try {
    const cache = await caches.open(RURI_CACHE);
    return (await Promise.all(RURI_ASSETS.map((a) => cache.match(assetUrl(a.url))))).every(Boolean);
  } catch { return false; }
}
export async function removeRuri() {
  localStorage.removeItem(RURI_READY);
  if (globalThis.caches) await caches.delete(RURI_CACHE);
}
