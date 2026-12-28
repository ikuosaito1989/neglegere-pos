import { env, pipeline } from "@huggingface/transformers";
import { LOCAL_AI_MODEL,LOCAL_AI_REVISION,LOCAL_AI_CACHE,type ModelBackend } from "./local-ai-model";
type Command={id:number;operation:"load";backend:ModelBackend;download:boolean}|{id:number;operation:"ask";system:string;question:string};
const port=self as unknown as DedicatedWorkerGlobalScope;
let generator: Awaited<ReturnType<typeof pipeline<"text-generation">>>|undefined;
let working=false;
let allowDownload=false;
let wroteFailed=false;
let currentId=0;
const underlyingFetch=globalThis.fetch.bind(globalThis);
const ortRoot="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/";
const hfRoot="https://huggingface.co/"+LOCAL_AI_MODEL+"/resolve/"+LOCAL_AI_REVISION+"/";
const allowed=(url:string)=>url.startsWith(hfRoot)||url.startsWith(ortRoot);
env.allowLocalModels=false;
env.useBrowserCache=false;
env.useFSCache=false;
env.useCustomCache=true;
env.useWasmCache=true;
// File retrieval only; question/data strings must never be used as URLs or request bodies.
env.fetch=async(input,init)=>{
 const raw=typeof input==="string"?input:input.href;
 const main="https://huggingface.co/"+LOCAL_AI_MODEL+"/resolve/main/";
 const u=raw.startsWith(main)?hfRoot+raw.slice(main.length):raw;
 if(!allowed(u)||init?.body)throw Error("local-model-cache-only");
 if(!allowDownload){
   const cache=await caches.open(LOCAL_AI_CACHE);
   const cached=await cache.match(raw)??await cache.match(u);
   if(cached)return cached;
   // Optional Hub files may not exist. A cache miss must never trigger a network request.
   return new Response(null,{status:404});
 }
 return underlyingFetch(u,{...init,credentials:"omit",referrerPolicy:"no-referrer"});
};
function send(kind:string,data:object={}){port.postMessage({id:currentId,kind,...data});}
async function generate(system:string,question:string,max=320){
 if(!generator)throw Error("not-ready");
 const out=await generator([{role:"system",content:system},{role:"user",content:question}],{
   do_sample:false,max_new_tokens:max,return_full_text:false,enable_thinking:false,
 });
 const generated=(out as {generated_text?:unknown}[])[0]?.generated_text;
 const text=Array.isArray(generated)?generated.findLast(m=>m?.role==="assistant")?.content:generated;
 if(typeof text!=="string"||!text.trim())throw Error("empty");
 return text.trim();
}
port.onmessage=async(e:MessageEvent<Command>)=>{
 const m=e.data;
 if(working){port.postMessage({id:m.id,kind:"error"});return;}
 working=true;currentId=m.id;
 try{
  if(m.operation==="load"){
   allowDownload=m.download;
   const cache=await caches.open(LOCAL_AI_CACHE);
   const key=(k:string)=>new URL(k,port.location.origin+"/").href;
   env.customCache={
     async match(k){return (await cache.match(key(k)))??undefined;},
     async put(k,response){try{await cache.put(key(k),response);}catch(err){wroteFailed=true;throw err;}},
     delete:k=>cache.delete(key(k)),
   };
   if(env.backends.onnx.wasm){env.backends.onnx.wasm.numThreads=1;env.backends.onnx.wasm.proxy=false;}
   generator=await pipeline("text-generation",LOCAL_AI_MODEL,{
    revision:LOCAL_AI_REVISION,device:m.backend,dtype:m.backend==="wasm"?{decoder_model_merged:"q4",embed_tokens:"fp16"}:"q4",
    progress_callback:(p)=>{
     if(p.status==="progress")send("progress",{file:p.file,loaded:p.loaded,total:p.total});
    }
   });
   if(m.download){
    await generate("短く返答してください。","こんにちは",12);
    if(wroteFailed)throw Error("cache-write-failed");
    const keys=await cache.keys();
    if(!["decoder_model_merged_q4.onnx_data",m.backend==="wasm"?"embed_tokens_fp16.onnx_data":"embed_tokens_q4.onnx_data"].every(s=>keys.some(k=>k.url.endsWith("/"+s))))throw Error("cache-incomplete");
   }
   allowDownload=false;
   send("ready");
  }else if(m.operation==="ask"){
   allowDownload=false;
   if(m.system.length>20000||m.question.length>8000)throw Error("input-limit");
   send("answer",{text:await generate(m.system,m.question)});
  }
 }catch(error){if(m.operation==="load")console.warn("Local model initialization failed:", error instanceof Error?error.message:"unknown");allowDownload=false;send("error");}finally{working=false;}
};
