import { z } from "zod";

const origin = "https://opendata.neglegere.com";
const postalBase = "/v1/town-postal-codes";
const prefecturePath = "/v1/prefectures.json";
const code6=z.string().regex(/^\d{6}$/);
const postcode=z.string().regex(/^\d{7}$/);
const part=z.object({path:z.string().regex(/^\/v1\/town-postal-codes\/\d{6}\/\d+\.json$/),start:z.int().nonnegative(),count:z.int().positive()});
const shard=z.object({first:postcode,last:postcode,path:z.string().regex(/^\/v1\/town-postal-codes\/related\/post-code\/\d+\.json$/)});
const area=z.object({lg_code:code6,pref:z.string().min(1),county:z.string().optional(),city:z.string().optional(),ward:z.string().optional()});
const postalRow=area.extend({post_code:postcode,kyoto_st:z.string().optional(),oaza_cho:z.string().optional(),chome:z.string().optional(),koaza:z.string().optional()});
export type AddressChoice={prefecture:string;municipality:string;town:string;lgCode:string};
export type PrefectureChoice={code:string;name:string};
export type MunicipalityChoice={code:string;name:string};
const maxResponse=24*1024*1024;
const maxPages=64;
const maxParts=512;

export const normalizePostalCode=(input:string)=>input.normalize("NFKC").replace(/[\s\-‐‑–—−]/g,"");

async function json(path:string,signal?:AbortSignal){
  const url=new URL(path,origin);
  if(url.origin!==origin||!url.pathname.startsWith("/v1/")||url.search||url.hash)throw Error("住所データの参照先が不正です");
  const timeout=AbortSignal.timeout(8000);
  const response=await fetch(url.href,{method:"GET",credentials:"omit",redirect:"error",signal:signal?AbortSignal.any([signal,timeout]):timeout});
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
  const rows=area.array().parse(await json("/v1/prefectures/"+code+"/cities.json",signal));
  const distinct=new Map<string,MunicipalityChoice>();
  for(const row of rows){if(row.lg_code.slice(0,2)!==code.slice(0,2))throw Error("市区町村データを確認できません");const name=municipality(row);if(name&&!distinct.has(name))distinct.set(name,{code:row.lg_code,name});}
  return [...distinct.values()];
}
export async function lookupPostalAddress(input:string,signal?:AbortSignal):Promise<AddressChoice[]>{
  const code=postcode.parse(normalizePostalCode(input));
  const index=z.object({shards:shard.array().max(1000)}).parse(await json(postalBase+"/related/post-code.json",signal));
  const matching=index.shards.filter(s=>s.first<=code&&s.last>=code);
  if(!matching.length)return [];
  if(matching.length!==1)throw Error("郵便番号の索引を確認できません");
  const bucket=z.record(z.string(),part.array().max(maxParts)).parse(await json(matching[0].path,signal));
  const parts=bucket[code]??[];
  const paths=[...new Set(parts.map(p=>p.path))];
  if(paths.length>maxPages)throw Error("候補が多いため住所を手入力してください");
  const pages=new Map<string,z.infer<typeof postalRow>[]>();
  for(let i=0;i<paths.length;i+=4){
    const batch=paths.slice(i,i+4);
    await Promise.all(batch.map(async path=>{pages.set(path,postalRow.array().parse(await json(path,signal)));}));
  }
  const distinct=new Map<string,AddressChoice>();
  for(const p of parts){
    const rows=pages.get(p.path);
    if(!rows||p.start+p.count>rows.length)throw Error("郵便番号データを確認できません");
    for(const row of rows.slice(p.start,p.start+p.count)){
      if(row.post_code!==code)throw Error("郵便番号データが一致しません");
      const choice={prefecture:row.pref,municipality:municipality(row),town:[row.kyoto_st,row.oaza_cho,row.chome,row.koaza].filter(Boolean).join(""),lgCode:row.lg_code};
      if(!choice.municipality)continue;
      distinct.set(JSON.stringify(choice),choice);
    }
  }
  return [...distinct.values()];
}
