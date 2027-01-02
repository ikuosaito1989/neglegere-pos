// Fixed public model files; query text is never placed in any URL or request.
import { native } from "./platform";
import { RuriError } from "./manual-ruri-error";

export const RURI_MODEL = "onnx-community/ruri-v3-30m-ONNX";
export const RURI_REVISION = "1b41a27f31213fc55a9c4653c067770e39406408";
const modelRoot = "https://huggingface.co/" + RURI_MODEL + "/resolve/" + RURI_REVISION + "/";
const tokenizerRoot = "https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/";
export const RURI_ASSETS = [
  { id: "model", url: modelRoot + "onnx/model_int8.onnx", bytes: 37048575, sha256:"bd07545fa4eb8e7765939536944da1138a7e61441d81633adfa1faf218df6bb1" },
  { id: "tokenizer", url: tokenizerRoot + "tokenizer.json", bytes: 6724873, sha256:"0a94ac9a0a02c067bdef25b72ae9f4ee33f48f552e55988d444f6d25eeb1d062" },
  { id: "tokenizerConfig", url: tokenizerRoot + "tokenizer_config.json", bytes: 3779, sha256:"34004511993472f15c7202074284c57788c161fb6567de164b8e0c0266f155e4" },
  { id: "runtime", url: "/manual-ruri-ort-1.31.1.wasm", bytes: 14848852, sha256:"4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
] as const;
type Asset=typeof RURI_ASSETS[number];
export const RURI_CACHE = "pos-manual-ruri-v1-" + RURI_REVISION;
export const RURI_NATIVE_DB = "pos-manual-ruri-native-v1";
const files="assets";
export const RURI_READY = "pos.manualRuri.ready";
// One automatic attempt per pinned revision, including cancellation/failure.
// Explicit removal stays disabled across future model revisions until the
// user chooses a manual preparation; an already-ready manual model is shared.
export const RURI_AUTO_ATTEMPT="pos.manualRuri.autoAttempt";
export const RURI_AUTO_DISABLED="pos.manualRuri.autoDisabled";
const backgroundStops=new Set<()=>void>();
export function subscribeRuriBackgroundStop(fn:()=>void){backgroundStops.add(fn);return ()=>{backgroundStops.delete(fn);};}
export function interruptRuriBackground(){for(const stop of backgroundStops)stop();}

export const RURI_MAX_LENGTH = 200;
// A custom URL scheme need not have a serializable origin. Its complete URL
// is a valid resolution base for the bundled runtime on WKWebView.
export function assetUrl(url: string) { return new URL(url, globalThis.location.href).href; }
export function isNativeRuriStorage(){return native?.editorClient==="ios" || (typeof location!=="undefined"&&location.protocol==="capacitor:");}
// WKWebView and Safari/WebKit can discard CacheStorage entries across
// documents. Use the proven ArrayBuffer IDB persistence in those engines;
// Chromium/Android keep their existing CacheStorage behavior.
export function usesRuriPageStorage(){
 if(isNativeRuriStorage())return true;
 const ua=typeof navigator!=="undefined"?navigator.userAgent:"";
 return /AppleWebKit\//i.test(ua)&&!/Chrome\/|Chromium\/|Edg\/|OPR\/|SamsungBrowser\/|Android/i.test(ua);
}
const RURI_LEGACY_BLOCK="pos.manualRuri.legacyRemoved";
function legacyAllowed(){return !isNativeRuriStorage()&&!localStorage.getItem(RURI_LEGACY_BLOCK);}
async function legacyRuriFile(asset:Asset,signal?:AbortSignal){
 if(!legacyAllowed()||!globalThis.caches)return undefined;
 let response:Response|undefined;
 try{const cache=await caches.open(RURI_CACHE);response=await cache.match(assetUrl(asset.url));}catch{return undefined;}
 if(!response)return undefined;
 if(signal?.aborted)throw new RuriError("closed");
 const data=await response.arrayBuffer();
 await verifyRuriBytes(data,asset);
 if(signal?.aborted)throw new RuriError("closed");
 return data;
}

export async function verifyRuriBytes(value:ArrayBuffer,asset:{bytes:number;sha256:string}){
  if(value.byteLength!==asset.bytes)throw new RuriError("integrity");
  let hash:string;
  try{hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",value)),b=>b.toString(16).padStart(2,"0")).join("");}catch{throw new RuriError("integrity");}
  if(hash!==asset.sha256)throw new RuriError("integrity");
}
// WebKit's IDB Blob persistence can fail even when ordinary IDB is
// available (observed in the WebKit headless probe). Store ArrayBuffer
// values instead. Keep tiny metadata separately to avoid copying ~60MB
// on every readiness/focus check. Both rows are written in one transaction.
type AssetMeta={id:string;revision:string;sha256:string;bytes:number};
type StoredAsset=AssetMeta&{data:ArrayBuffer};
const metaKey=(asset:Asset)=>"meta:"+asset.id;
function matchesMeta(row:AssetMeta|undefined,asset:Asset):boolean{
 return row?.revision===RURI_REVISION&&row.sha256===asset.sha256&&row.bytes===asset.bytes;
}
function matches(row:StoredAsset|undefined,asset:Asset):row is StoredAsset{
 return Boolean(row&&row.id===asset.id&&matchesMeta(row,asset)&&row.data instanceof ArrayBuffer&&row.data.byteLength===asset.bytes);
}
function openNative(signal?:AbortSignal):Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new RuriError("closed"));return;}
  let req:IDBOpenDBRequest;
  try{req=indexedDB.open(RURI_NATIVE_DB,1);}catch{reject(new RuriError("storage"));return;}
  let settled=false;
  const abort=()=>fail("closed");
  const timer=setTimeout(()=>fail("storage"),10000);
  function cleanup(){clearTimeout(timer);signal?.removeEventListener("abort",abort);}
  function fail(reason:"storage"|"closed"){
   if(settled)return;settled=true;cleanup();reject(new RuriError(reason));
  }
  signal?.addEventListener("abort",abort,{once:true});
  if(signal?.aborted)abort();
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(files))req.result.createObjectStore(files,{keyPath:"id"});};
  req.onerror=req.onblocked=()=>fail("storage");
  req.onsuccess=()=>{
   const db=req.result;
   // An already rejected open can still succeed when a lock is released.
   if(settled){db.close();return;}
   settled=true;cleanup();resolve(db);
  };
 });
}
async function nativeTx<T>(mode:IDBTransactionMode,action:(store:IDBObjectStore)=>IDBRequest<T>,signal?:AbortSignal):Promise<T>{
 const db=await openNative(signal);
 try{
  if(signal?.aborted)throw new RuriError("closed");
  return await new Promise<T>((resolve,reject)=>{
   const tx=db.transaction(files,mode);const req=action(tx.objectStore(files));
   const abort=()=>{try{tx.abort();}catch{}};
   const timer=setTimeout(abort,15000);
   function cleanup(){clearTimeout(timer);signal?.removeEventListener("abort",abort);}
   signal?.addEventListener("abort",abort,{once:true});
   tx.oncomplete=()=>{cleanup();if(signal?.aborted)reject(new RuriError("closed"));else resolve(req.result);};
   tx.onabort=()=>{cleanup();reject(new RuriError(signal?.aborted?"closed":"storage"));};
   tx.onerror=()=>{cleanup();reject(new RuriError("storage"));};
  });
 }catch(error){throw error instanceof RuriError?error:new RuriError("storage");}
 finally{db.close();}
}
async function getNative(asset:Asset,signal?:AbortSignal){
 const row=await nativeTx<StoredAsset|undefined>("readonly",store=>store.get(asset.id),signal);
 return matches(row,asset)?row:undefined;
}
function localRuntimeXHR(url:string,signal:AbortSignal):Promise<ArrayBuffer>{
 // WKWebView's URL scheme handler may support XHR but not fetch for a
 // bundled asset. This fallback accepts only the fixed local WASM URL;
 // the bytes are verified before use, and no remote request uses XHR.
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new RuriError("closed"));return;}
  const xhr=new XMLHttpRequest();
  const abort=()=>xhr.abort();
  function finish(){signal.removeEventListener("abort",abort);}
  xhr.open("GET",url,true);xhr.responseType="arraybuffer";xhr.timeout=60000;
  xhr.onload=()=>{finish();if((xhr.status===0||xhr.status===200)&&xhr.response instanceof ArrayBuffer)resolve(xhr.response);else reject(new RuriError("runtime"));};
  xhr.onerror=xhr.ontimeout=()=>{finish();reject(new RuriError("runtime"));};
  xhr.onabort=()=>{finish();reject(new RuriError("closed"));};
  signal.addEventListener("abort",abort,{once:true});xhr.send();
 });
}
async function downloadNative(asset:Asset,signal:AbortSignal){
 const url=assetUrl(asset.url);
 const local=asset.id==="runtime";
 let value:ArrayBuffer;
 try{
  const response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",signal});
  if(!response.ok)throw new RuriError(local?"runtime":"download");
  if(!local){
   const final=new URL(response.url);
   if(final.protocol!=="https:"||(final.hostname!=="huggingface.co"&&!final.hostname.endsWith(".hf.co")))throw new RuriError("download");
  }
  value=await response.arrayBuffer();
 }catch(error){
  if(signal.aborted)throw new RuriError("closed");
  if(!local)throw error instanceof RuriError?error:new RuriError("download");
  value=await localRuntimeXHR(url,signal);
 }
 if(signal.aborted)throw new RuriError("closed");
 await verifyRuriBytes(value,asset);
 if(signal.aborted)throw new RuriError("closed");
 return value;
}
/** The native page owns all I/O. The worker receives only four fixed model
 * assets as transferable bytes; no custom scheme URL or CacheStorage call. */
export async function nativeRuriAssets(download:boolean,signal:AbortSignal,progress?:(file:string)=>void){
 const result:ArrayBuffer[]=[];
 const removedAt=localStorage.getItem(RURI_LEGACY_BLOCK);
 const current=()=>!signal.aborted&&localStorage.getItem(RURI_LEGACY_BLOCK)===removedAt;
 for(const i of [3,1,2,0]){
  const asset=RURI_ASSETS[i];
  if(!current())throw new RuriError("closed");
  const cached=await getNative(asset,signal);
  let value:ArrayBuffer;
  if(cached){
   value=cached.data;
   await verifyRuriBytes(value,asset);
  }else{
   // Migrate an existing Safari/PWA public cache without downloading it.
   // Only verified bytes enter the new storage. Partial migration remains
   // resumable; native iOS never depends on CacheStorage.
   const legacy=await legacyRuriFile(asset,signal);
   if(legacy)value=legacy;
   else{if(!download)throw new RuriError("offline-cache");value=await downloadNative(asset,signal);}
   const row:StoredAsset={id:asset.id,revision:RURI_REVISION,sha256:asset.sha256,bytes:asset.bytes,data:value};
   const meta:AssetMeta={id:metaKey(asset),revision:RURI_REVISION,sha256:asset.sha256,bytes:asset.bytes};
   await nativeTx("readwrite",store=>{if(!current())throw new RuriError("closed");store.put(row);return store.put(meta);},signal);
  }
  if(!current())throw new RuriError("closed");
  result[i]=value;progress?.(asset.id);
 }
 // Clear duplicate public cache only after all four bytes were verified
 // and saved in IDB. No business data or conversation history is touched.
 if(!current())throw new RuriError("closed");
 if(legacyAllowed()&&globalThis.caches)try{await caches.delete(RURI_CACHE);}catch{/* IDB is already complete. */}
 return result;
}
export async function ruriReady() {
  return localStorage.getItem(RURI_READY) === RURI_REVISION && await ruriAssetsCached();
}
/** Check the files before publishing the ready marker. A cancelled download
 * can leave an incomplete cache, but never a false ready state. */
export async function ruriAssetsCached() {
  try {
    if(usesRuriPageStorage()){
      const rows=await nativeTx<AssetMeta[]>("readonly",store=>store.getAll(IDBKeyRange.bound("meta:","meta:\uffff")));
      const keys=new Set(await nativeTx<IDBValidKey[]>("readonly",store=>store.getAllKeys()));
      const missing=RURI_ASSETS.filter(asset=>!keys.has(asset.id)||!matchesMeta(rows.find(row=>row.id===metaKey(asset)),asset));
      if(!missing.length)return true;
      if(!legacyAllowed()||!globalThis.caches)return false;
      const legacy=await caches.open(RURI_CACHE);
      return (await Promise.all(missing.map(asset=>legacy.match(assetUrl(asset.url))))).every(Boolean);
    }
    if(!globalThis.caches)return false;
    const cache = await caches.open(RURI_CACHE);
    return (await Promise.all(RURI_ASSETS.map((a) => cache.match(assetUrl(a.url))))).every(Boolean);
  } catch { return false; }
}
export async function removeRuri() {
  interruptRuriBackground();
  localStorage.setItem(RURI_AUTO_DISABLED,"1");
  localStorage.removeItem(RURI_READY);
  if(usesRuriPageStorage()){
   // Never resurrect a legacy WebKit cache after an explicit deletion,
   // even if its old cache is temporarily inaccessible.
   localStorage.setItem(RURI_LEGACY_BLOCK,Date.now()+":"+Math.random());
   await nativeTx("readwrite",store=>store.clear());
   if(!isNativeRuriStorage()&&globalThis.caches)await caches.delete(RURI_CACHE);
   return;
  }
  if (globalThis.caches) await caches.delete(RURI_CACHE);
}
