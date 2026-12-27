import { z } from "zod";

const origin = "https://opendata.neglegere.com";
const postalBase = "/v1/town-postal-codes";
const prefecturePath = "/v1/prefectures/all";
const cityPath = "/v1/cities/all";
const code6=z.string().regex(/^\d{6}$/);
const postcode=z.string().regex(/^\d{7}$/);
const area=z.object({lg_code:code6,pref:z.string().min(1),county:z.string().optional(),city:z.string().optional(),ward:z.string().optional()});
const postalRow=area.extend({post_code:postcode,kyoto_st:z.string().optional(),oaza_cho:z.string().optional(),chome:z.string().optional(),koaza:z.string().optional()});
export type AddressChoice={prefecture:string;municipality:string;town:string;lgCode:string};
export type PrefectureChoice={code:string;name:string};
export type MunicipalityChoice={code:string;name:string};
const maxResponse=24*1024*1024;
const maxMunicipalities=16;
const localIndexPath=/^\/postal-index\/[0-9]\.json$/;

export const normalizePostalCode=(input:string)=>input.normalize("NFKC").replace(/[\s\-‐‑–—−]/g,"");

async function json(path:string,signal?:AbortSignal){
  const local=localIndexPath.test(path);
  const url=local?path:new URL(path,origin);
  if(typeof url!=="string"&&(url.origin!==origin||!url.pathname.startsWith("/v1/")||url.search||url.hash))throw Error("住所データの参照先が不正です");
  const timeout=AbortSignal.timeout(8000);
  const response=await fetch(typeof url==="string"?url:url.href,{method:"GET",credentials:"omit",redirect:"error",signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok||!response.body)throw Error("住所検索を利用できません");
  if(Number(response.headers.get("content-length")??0)>maxResponse){await response.body.cancel();throw Error("住所データが大きすぎます");}
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,body="";
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxResponse)throw Error("住所データが大きすぎます");body+=decoder.decode(value,{stream:true});}
    return JSON.parse(body+decoder.decode()) as unknown;
  }finally{await reader.cancel().catch(()=>undefined);}
}
const municipality=(row:z.infer<typeof area>)=>[row.county,row.city,row.ward].filter(Boolean).join("");
export async function addressPrefectures(signal?:AbortSignal):Promise<PrefectureChoice[]>{
  const rows=area.array().parse(await json(prefecturePath,signal));
  const distinct=new Map<string,PrefectureChoice>();
  for(const row of rows)if(!distinct.has(row.pref))distinct.set(row.pref,{code:row.lg_code,name:row.pref});
  if(distinct.size!==47)throw Error("都道府県データを確認できません");
  return [...distinct.values()];
}
export async function addressMunicipalities(code:string,signal?:AbortSignal):Promise<MunicipalityChoice[]>{
  code6.parse(code);
  const rows=area.array().parse(await json(cityPath,signal));
  const distinct=new Map<string,MunicipalityChoice>();
  for(const row of rows){if(row.lg_code.slice(0,2)!==code.slice(0,2))continue;const name=municipality(row);if(name&&!distinct.has(name))distinct.set(name,{code:row.lg_code,name});}
  return [...distinct.values()];
}
export async function lookupPostalAddress(input:string,signal?:AbortSignal):Promise<AddressChoice[]>{
  const code=postcode.parse(normalizePostalCode(input));
  // The public OpenData ABR API exposes exact municipality keys, not postal-code
  // lookup. This small generated lookup table contains only postal→municipality
  // IDs; actual address rows are read live from the verified public API.
  const bucket=z.record(postcode,code6.array().min(1).max(maxMunicipalities)).parse(await json("/postal-index/"+code[0]+".json",signal));
  const codes=[...new Set(bucket[code]??[])];
  const distinct=new Map<string,AddressChoice>();
  for(let i=0;i<codes.length;i+=4){
    const group=await Promise.all(codes.slice(i,i+4).map(async lgCode=>{
      const rows=postalRow.array().parse(await json(postalBase+"/by-key/"+lgCode,signal));
      if(rows.some(row=>row.lg_code!==lgCode))throw Error("住所データの自治体が一致しません");
      return rows;
    }));
    for(const row of group.flat()){
      if(row.post_code!==code)continue;
      const choice={prefecture:row.pref,municipality:municipality(row),town:[row.kyoto_st,row.oaza_cho,row.chome,row.koaza].filter(Boolean).join(""),lgCode:row.lg_code};
      if(!choice.municipality)continue;
      distinct.set(JSON.stringify(choice),choice);
    }
  }
  return [...distinct.values()];
}
