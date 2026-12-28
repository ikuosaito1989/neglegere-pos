// A separate versioned cache; never delete POS data or the PWA cache.
export const LOCAL_AI_MODEL = "onnx-community/Qwen3.5-0.8B-ONNX-OPT";
export const LOCAL_AI_REVISION = "9a4c21d8f724176b0a7edaaed36303044451886e";
export const LOCAL_AI_CACHE = "pos-local-ai-qwen35-08b-" + LOCAL_AI_REVISION;
export const LOCAL_AI_READY = "pos.localAi.ready";
export const LOCAL_AI_MODE = "pos.localAi.mode";
export const LOCAL_AI_CHANGE = "pos:local-ai-changed";
export const LOCAL_AI_ESTIMATED_BYTES = 1150 * 1024 * 1024;
export const LOCAL_AI_REQUIRED_FREE = 1600 * 1024 * 1024;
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
    if(v===LOCAL_AI_REVISION+":webgpu")return "webgpu";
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
export async function checkModelCache() {
  if(!localReady()||!globalThis.caches)return false;
  try {
    const c=await caches.open(LOCAL_AI_CACHE);
    const keys=await c.keys();
    // Require both large external weight files, not merely the model metadata.
    return ["decoder_model_merged_q4.onnx_data",localReady()==="wasm"?"embed_tokens_fp16.onnx_data":"embed_tokens_q4.onnx_data"].every(s=>keys.some(k=>k.url.endsWith("/"+s)));
  }catch{return false;}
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
