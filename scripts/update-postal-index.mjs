// Refresh the compact postcode -> municipality index from the published, verified
// Neglegere OpenData ABR snapshot, without copying addresses into the POS.
// Run: node scripts/update-postal-index.mjs
import {createHash} from "node:crypto";
import {mkdir,writeFile} from "node:fs/promises";

const origin="https://opendata.neglegere.com";
const dataset=origin+"/v1/town-postal-codes/metadata";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const postcode=/^[0-9]{7}$/;
const municipality=/^[0-9]{6}$/;
const maxBytes=25*1024*1024;
async function get(url){
  const response=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error(url+" HTTP "+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length>maxBytes)throw Error("Source exceeds published Static Assets limit");
  return {bytes,data:JSON.parse(bytes.toString("utf8"))};
}
const first=await get(dataset);
const metadata=first.data;
if(!Number.isSafeInteger(metadata.rowCount)||metadata.rowCount<1||!Array.isArray(metadata.jsonFiles)||!metadata.jsonFiles.length)throw Error("Invalid ABR metadata");
const index=new Map();
const sourceFiles=[];
let rowCount=0;
for(const [i,file] of metadata.jsonFiles.entries()){
  if(file.url!==origin+"/v1/town-postal-codes/files/"+(i+1)||!Number.isSafeInteger(file.rowCount))throw Error("Invalid ABR file location/count");
  const {bytes,data:rows}=await get(file.url);
  if(!Array.isArray(rows)||rows.length!==file.rowCount)throw Error("Invalid ABR row count: "+file.url);
  sourceFiles.push({url:file.url,rowCount:file.rowCount,sha256:sha(bytes)});
  for(const row of rows){
    if(typeof row.post_code!=="string"||typeof row.lg_code!=="string"||!postcode.test(row.post_code)||!municipality.test(row.lg_code))throw Error("Invalid ABR postal or municipality code");
    if(!index.has(row.post_code))index.set(row.post_code,new Set());
    index.get(row.post_code).add(row.lg_code);
    rowCount++;
  }
}
if(rowCount!==metadata.rowCount||!(await get(dataset)).bytes.equals(first.bytes))throw Error("ABR changed while building the index");
const buckets=Array.from({length:10},()=>new Map());
for(const code of [...index.keys()].sort())buckets[Number(code[0])].set(code,[...index.get(code)].sort());
const encoded=buckets.map(bucket=>"{"+[...bucket].map(([code,ids])=>JSON.stringify(code)+":"+JSON.stringify(ids)).join(",")+"}\n");
for(const [i,value] of encoded.entries()){
  const rows=JSON.parse(value);
  if(Object.keys(rows).length!==buckets[i].size)throw Error("Index coverage error");
  for(const [code,ids] of Object.entries(rows)){
    if(!index.has(code)||JSON.stringify(ids)!==JSON.stringify([...index.get(code)].sort()))throw Error("Index mismatch: "+code);
  }
}
const manifest={dataset,sourceUrl:metadata.sourceUrl,terms:metadata.terms,lastModified:metadata.lastModified,rowCount,postalCodeCount:index.size,sourceFiles,buckets:encoded.map((bytes,i)=>({path:"/postal-index/"+i+".json",sha256:sha(bytes),postalCodeCount:buckets[i].size}))};
await mkdir("public/postal-index",{recursive:true});
for(const [i,value] of encoded.entries())await writeFile("public/postal-index/"+i+".json",value);
await writeFile("public/postal-index/manifest.json",JSON.stringify(manifest,null,2)+"\n");
console.log("Verified "+rowCount+" source rows and "+index.size+" postal codes.");
