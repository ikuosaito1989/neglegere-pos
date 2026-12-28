import { Wllama } from "@wllama/wllama";
import { LOCAL_AI_MODEL,LOCAL_AI_REVISION,LOCAL_AI_CACHE,LOCAL_AI_MODEL_FILE,LOCAL_AI_MODEL_BYTES,LOCAL_AI_RUNTIME_FILES,modelDirectory,type ModelBackend } from "./local-ai-model";
type Command={id:number;operation:"load";backend:ModelBackend;download:boolean}|{id:number;operation:"ask";system:string;question:string};
const port=self as unknown as DedicatedWorkerGlobalScope;
let engine:Wllama|undefined,working=false,currentId=0;
const hfUrl="https://huggingface.co/"+LOCAL_AI_MODEL+"/resolve/"+LOCAL_AI_REVISION+"/"+LOCAL_AI_MODEL_FILE;
function send(kind:string,data:object={}){port.postMessage({id:currentId,kind,...data});}
async function modelFile(download:boolean){
 const dir=await modelDirectory(download);
 if(download){
  // Stream directly into OPFS. No full-sized ArrayBuffer or duplicate CacheStorage copy.
  const handle=await dir.getFileHandle(LOCAL_AI_MODEL_FILE,{create:true});
  const file=await handle.createSyncAccessHandle();
  try{
   file.truncate(0);
   const response=await fetch(hfUrl,{credentials:"omit",referrerPolicy:"no-referrer"});
   if(!response.ok||!response.body)throw Error("model-download");
   const reader=response.body.getReader();let offset=0;
   try{
    while(true){
     const {done,value}=await reader.read();if(done)break;
     if(offset+value.length>LOCAL_AI_MODEL_BYTES)throw Error("model-size");
     const count=file.write(value,{at:offset});if(count!==value.length)throw Error("model-write");
     offset+=count;send("progress",{file:LOCAL_AI_MODEL_FILE,loaded:offset,total:LOCAL_AI_MODEL_BYTES});
    }
    if(offset!==LOCAL_AI_MODEL_BYTES)throw Error("model-size");
    file.flush();
   }finally{await reader.cancel().catch(()=>undefined);}
  }finally{file.close();}
 }
 const result=await (await dir.getFileHandle(LOCAL_AI_MODEL_FILE)).getFile();
 if(result.size!==LOCAL_AI_MODEL_BYTES)throw Error("model-incomplete");
 return result;
}
async function runtimeUrls(download:boolean){
 const cache=await caches.open(LOCAL_AI_CACHE);
 const urls:string[]=[];
 for(const path of LOCAL_AI_RUNTIME_FILES){
  let response=await cache.match(path);
  if(!response&&download){
   response=await fetch(path,{credentials:"same-origin"});
   if(!response.ok)throw Error("runtime-download");
   await cache.put(path,response.clone());
  }
  if(!response)throw Error("runtime-incomplete");
  const blob=await response.blob();
  if(download)send("progress",{file:path,loaded:blob.size,total:blob.size});
  urls.push(URL.createObjectURL(blob));
 }
 return urls;
}
async function generate(system:string,question:string,max=160){
 if(!engine)throw Error("not-ready");
 const result=await engine.createChatCompletion({
  messages:[{role:"system",content:system},{role:"user",content:question}],
  chat_template_kwargs:{enable_thinking:false},temperature:0.1,top_k:50,penalty_repeat:1.05,max_tokens:max,stream:false,
 });
 const output=result.choices[0]?.message?.content;
 if(typeof output!=="string"||!output.trim())throw Error("empty");
 return output.trim();
}
port.onmessage=async(e:MessageEvent<Command>)=>{
 const m=e.data;
 if(working){port.postMessage({id:m.id,kind:"error"});return;}
 working=true;currentId=m.id;
 try{
  if(m.operation==="load"){
   if(m.backend!=="wasm")throw Error("unsupported-backend");
   const file=await modelFile(m.download);
   const [main,compat]=await runtimeUrls(m.download);
   // No external runtime CDN or automatic model fetching. Browser-specific
   // compatibility runtime is the locally built copy from the exact same version.
   engine=new Wllama({default:main},{suppressNativeLog:true});
   engine.setCompat({wasm:compat});
   try{
    await engine.loadModel([file],{n_ctx:2048,n_batch:128,n_ubatch:64,n_threads:1,n_gpu_layers:0,n_parallel:1,ctx_shift:false,warmup:false});
   }finally{URL.revokeObjectURL(main);URL.revokeObjectURL(compat);}
   if(m.download)await generate("短く返答してください。","こんにちは",12);
   send("ready");
  }else if(m.operation==="ask"){
   if(m.system.length>20000||m.question.length>8000)throw Error("input-limit");
   send("answer",{text:await generate(m.system,m.question)});
  }
 }catch(error){
  if(m.operation==="load")console.warn("Local model initialization failed:",error instanceof Error?error.message:"unknown");
  send("error");
 }finally{working=false;}
};
