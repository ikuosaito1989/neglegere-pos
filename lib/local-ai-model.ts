// A separate versioned cache; never delete POS data or the PWA cache.
export const LOCAL_AI_MODEL = "unsloth/Qwen3-0.6B-GGUF";
export const LOCAL_AI_REVISION = "806a22a434e7998d9a23f2b219608f537fac4ea4";
export const LOCAL_AI_CACHE = "pos-local-ai-qwen3-06b-gguf-" + LOCAL_AI_REVISION;
export const LOCAL_AI_READY = "pos.localAi.ready";
export const LOCAL_AI_MODE = "pos.localAi.mode";
export const LOCAL_AI_CHANGE = "pos:local-ai-changed";
export const LOCAL_AI_MODEL_FILE = "Qwen3-0.6B-Q4_K_M.gguf";
export const LOCAL_AI_MODEL_BYTES = 396705152;
export const LOCAL_AI_RUNTIME_FILES = ["/local-ai-wllama-4.1.0.wasm", "/local-ai-wllama-compat-4.1.0.wasm"] as const;
export const LOCAL_AI_ESTIMATED_BYTES = LOCAL_AI_MODEL_BYTES + 10126184 + 16841276;
export const LOCAL_AI_REQUIRED_FREE = 550 * 1024 * 1024;
export type AiMode = "cloud" | "local";
export type ModelBackend = "wasm" | "webgpu";
export type ModelProgress = { file: string; loaded: number; total: number };
export function mode(): AiMode {
  if (typeof window === "undefined") return "cloud";
  try { return localStorage.getItem(LOCAL_AI_MODE)==="local" ? "local" : "cloud"; } catch { return "cloud"; }
}
export function localReady(): ModelBackend | undefined {
  if (typeof window === "undefined") return;
  try {
    const v=localStorage.getItem(LOCAL_AI_READY);
    if(v===LOCAL_AI_REVISION+":wasm")return "wasm";
  }catch{}
}
export function setMode(value:AiMode){
  localStorage.setItem(LOCAL_AI_MODE,value);
  window.dispatchEvent(new Event(LOCAL_AI_CHANGE));
}
export function subscribeMode(fn:()=>void){
  window.addEventListener(LOCAL_AI_CHANGE,fn);
  window.addEventListener("storage",fn);
  return ()=>{window.removeEventListener(LOCAL_AI_CHANGE,fn);window.removeEventListener("storage",fn);};
}
// OPFS holds the single model file; only the small runtime binaries use Cache Storage.
export async function modelDirectory(create=false) {
  const root=await navigator.storage.getDirectory();
  return root.getDirectoryHandle(LOCAL_AI_CACHE,{create});
}
export async function checkModelCache() {
  if(!localReady()||!globalThis.caches||!navigator.storage?.getDirectory)return false;
  try {
    const dir=await modelDirectory();
    const model=await (await dir.getFileHandle(LOCAL_AI_MODEL_FILE)).getFile();
    if(model.size!==LOCAL_AI_MODEL_BYTES)return false;
    const cache=await caches.open(LOCAL_AI_CACHE);
    return (await Promise.all(LOCAL_AI_RUNTIME_FILES.map(p=>cache.match(p)))).every(Boolean);
  }catch{return false;}
}
export async function deleteLocalModel(){
  const modelCaches=[LOCAL_AI_CACHE,"pos-local-ai-qwen35-08b-gguf-c780444ba27c6b3f71a6353e1f504639e0c7ea5d","pos-local-ai-qwen35-08b-9a4c21d8f724176b0a7edaaed36303044451886e","pos-local-ai-lfm25-350m-657e078c94084481950a2d555a941481f715536b"];
  if(globalThis.caches){
    const names=await caches.keys();
    await Promise.all(names.filter(n=>modelCaches.includes(n)).map(n=>caches.delete(n)));
  }
  if(navigator.storage?.getDirectory){
    const root=await navigator.storage.getDirectory();
    for(const name of modelCaches){
      try{await root.removeEntry(name,{recursive:true});}
      catch(e){if(!(e instanceof DOMException&&e.name==="NotFoundError"))throw e;}
    }
  }
}
export function clearReady(){
  localStorage.removeItem(LOCAL_AI_READY);
  window.dispatchEvent(new Event(LOCAL_AI_CHANGE));
}
export function markReady(backend:ModelBackend){
  localStorage.setItem(LOCAL_AI_READY,LOCAL_AI_REVISION+":"+backend);
  window.dispatchEvent(new Event(LOCAL_AI_CHANGE));
}
type Reply={id:number;kind:"progress";file:string;loaded:number;total:number}|{id:number;kind:"ready"|"answer";text?:string}|{id:number;kind:"error"};
export class LocalModelClient {
  private worker:Worker;
  private seq=0;
  private pending=new Map<number,{resolve:(v:string)=>void;reject:()=>void;progress?:(p:ModelProgress)=>void;timer:ReturnType<typeof setTimeout>}>();
  private closed=false;
  constructor(){
    this.worker=new Worker("/local-ai-worker.js",{type:"module",name:"pos-local-ai"});
    this.worker.onmessage=(event:MessageEvent<Reply>)=>{
      const m=event.data,p=this.pending.get(m.id);
      if(!p)return;
      if(m.kind==="progress"){p.progress?.(m);return;}
      this.pending.delete(m.id);clearTimeout(p.timer);
      if(m.kind==="error")p.reject();else p.resolve(m.text??"");
    };
    this.worker.onerror=()=>this.close();
    this.worker.onmessageerror=()=>this.close();
  }
  private send(data:object,timeout:number,progress?:(p:ModelProgress)=>void){
    if(this.closed)return Promise.reject(Error("local-ai-closed"));
    const id=++this.seq;
    return new Promise<string>((resolve,reject)=>{
      const timer=setTimeout(()=>this.close(),timeout);
      this.pending.set(id,{resolve,reject:()=>reject(Error("local-ai-error")),progress,timer});
      this.worker.postMessage({...data,id});
    });
  }
  async load(backend:ModelBackend,download:boolean,progress?:(p:ModelProgress)=>void){
    await this.send({operation:"load",backend,download},download?15*60*1000:120000,progress);
  }
  ask(system:string,question:string){
    return this.send({operation:"ask",system,question},120000);
  }
  close(){
    if(this.closed)return;
    this.closed=true;this.worker.terminate();
    for(const p of this.pending.values()){clearTimeout(p.timer);p.reject();}
    this.pending.clear();
  }
}
