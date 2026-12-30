import { deriveReading, parseReadingDictionary, type ReadingFields } from "./product-readings";

let dictionary:Promise<Map<string,string>>|undefined;
// Repeated names/categories are common in neighbouring batches. The bounded
// memo is private to this worker (which the caller terminates on scope change).
const memo=new Map<string,string[]>();
function loadDictionary(){
  if(!dictionary)dictionary=(async()=>{
    const response=await fetch("/readings/ipadic-readings-v1.txt.gz");
    if(!response.ok||!response.body)throw Error("読み辞書を取得できません");
    const stream=response.body.pipeThrough(new DecompressionStream("gzip"));
    return parseReadingDictionary(await new Response(stream).text());
  })().catch(error=>{dictionary=undefined;throw error;});
  return dictionary;
}
self.addEventListener("message",async(event:MessageEvent<{id:number,products:ReadingFields[]}>)=>{
  const {id,products}=event.data;
  try{
    const words=await loadDictionary();
    if(products.length>500)throw Error("読み仮名バッチが大きすぎます");
    const rows=products.map(p=>deriveReading(p,words,memo));
    self.postMessage({id,rows});
  }catch{self.postMessage({id,error:true});}
});
