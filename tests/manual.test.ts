import {describe,it,expect} from "vitest";
import {existsSync,readFileSync} from "node:fs";
import {assertCloudManual} from "../scripts/manual-cloud-contract.mjs";
import sizes from "../app/manual/image-sizes.json";
import guide from "../public/manual-content/ja.json";
describe("公開操作マニュアル",()=>{
 const ids = guide.articles.map(a=>a.id);
 it("クラウドAIが公開マニュアルの全記事を検証・取得できる",()=>{
  expect(assertCloudManual(readFileSync("public/manual-content/ja.json","utf8")).articles.length).toBe(guide.articles.length);
 });
 it("重複した公開記事IDはモデル候補の不整合になる前に拒否する",()=>{
  const invalid=structuredClone(guide);invalid.articles.push(invalid.articles[0]);
  expect(()=>assertCloudManual(JSON.stringify(invalid))).toThrow();
 });
 it("手順が280文字を超えたらH06になる前にビルドを止める",()=>{
  const invalid=structuredClone(guide);
  invalid.articles.find(a=>a.id==="usage")!.steps[0]="あ".repeat(281);
  expect(()=>assertCloudManual(JSON.stringify(invalid))).toThrow();
 });
 it("入門と現行POSの5分類を含み識別子が重ならない",()=>{
  expect(guide.categories.map(c=>c.id)).toEqual(["start","products","print","register","sales","settings"]);
  expect(new Set(ids).size).toBe(ids.length);
  for(const c of guide.categories) expect(guide.articles.filter(a=>a.category===c.id).length).toBeGreaterThanOrEqual(3);
 });
 it.each(guide.articles)("$id に目的・手順・注意・実在画像・関連操作がある",a=>{
  expect(a.id).toMatch(/^[a-z0-9-]+$/);expect(guide.categories.some(c=>c.id===a.category)).toBe(true);
  expect(a.purpose.length).toBeGreaterThan(5);expect(a.steps.length).toBeGreaterThanOrEqual(3);expect(a.notice.length).toBeGreaterThan(8);
  expect(a.section.length).toBeGreaterThan(0);expect(a.figure.step).toBeGreaterThanOrEqual(1);expect(a.figure.step).toBeLessThanOrEqual(a.steps.length);expect(a.figure.src).toMatch(/^\/(manual-shots|lp)\/[a-z-]+\.webp$/);expect(existsSync("public"+a.figure.src)).toBe(true);expect(a.figure.alt.length).toBeGreaterThan(4);
  const size=(sizes as Record<string,number[]>)[a.figure.src];expect(size?.length).toBe(2);expect(size.every(n=>Number.isInteger(n)&&n>0)).toBe(true);
  expect(a.related.length).toBeGreaterThan(0);for(const peer of a.related){expect(peer).not.toBe(a.id);expect(ids).toContain(peer);}
 });
});

describe("オフラインAIの固定モデル資産",()=>{
 it("カスタムスキームでoriginがnullでも同梱WASMのURLを解決できる",async()=>{
  const {assetUrl,isNativeRuriStorage,usesRuriPageStorage}=await import("../lib/manual-ruri-model");
  const {vi}=await import("vitest");
  try{
   vi.stubGlobal("location",{origin:"null",href:"capacitor://pos.neglegere.invalid/index.html",protocol:"capacitor:"});
   expect(assetUrl("/manual-ruri-ort-1.31.1.wasm")).toBe("capacitor://pos.neglegere.invalid/manual-ruri-ort-1.31.1.wasm");
   expect(isNativeRuriStorage()).toBe(true);
   vi.stubGlobal("location",{origin:"https://pos.neglegere.com",href:"https://pos.neglegere.com/",protocol:"https:"});
   expect(isNativeRuriStorage()).toBe(false);
   vi.stubGlobal("navigator",{userAgent:"Mozilla/5.0 AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15"});
   expect(usesRuriPageStorage()).toBe(true);
   vi.stubGlobal("navigator",{userAgent:"Mozilla/5.0 AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36"});
   expect(usesRuriPageStorage()).toBe(false);
   vi.stubGlobal("navigator",{userAgent:"Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/143 Mobile"});
   expect(usesRuriPageStorage()).toBe(true);
  }finally{vi.unstubAllGlobals();}
 });
 it("SHA-256で同サイズの破損を拒否し、固定npm WASMのサイズとハッシュも一致する",async()=>{
  const {verifyRuriBytes,RURI_ASSETS}=await import("../lib/manual-ruri-model");
  const abc=new TextEncoder().encode("abc").buffer;
  const fixture={bytes:3,sha256:"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"};
  await expect(verifyRuriBytes(abc,fixture)).resolves.toBeUndefined();
  await expect(verifyRuriBytes(new TextEncoder().encode("abd").buffer,fixture)).rejects.toMatchObject({reason:"integrity"});
  await expect(verifyRuriBytes(new TextEncoder().encode("ab").buffer,fixture)).rejects.toMatchObject({reason:"integrity"});
  const runtime=RURI_ASSETS.find(asset=>asset.id==="runtime")!;
  const wasm=readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm");
  await expect(verifyRuriBytes(Uint8Array.from(wasm).buffer,runtime)).resolves.toBeUndefined();
 });
});

describe("public manual chat figures",()=>{
 it("resolves one reviewed figure for every exact article and rejects unclassified/store answers",async()=>{
  const {manualFigure,cloudManualFigure}=await import("../lib/manual-figures");
  for(const a of guide.articles){
   expect(manualFigure(a.id)).toMatchObject({articleId:a.id,src:a.figure.src,alt:a.figure.alt,step:a.figure.step});
   expect(cloudManualFigure({answer:"公開操作案内",article:a.id,private:false})?.src).toBe(a.figure.src);
  }
  for(const id of ["https://outside.invalid/photo.webp","/manual-shots/new-product-current.webp","new-product#other","../store/secret","unknown",undefined])expect(manualFigure(id)).toBeUndefined();
  for(const result of [
   {answer:"取引",article:"new-product",private:true},
   {answer:"古い不明な履歴",article:"new-product"},
   {answer:"取引",article:"new-product",private:false,links:[{}]},
   {answer:"集計",article:"new-product",private:false,presentation:{summary:[]}},
   {answer:"",article:"new-product",private:false},
  ])expect(cloudManualFigure(result)).toBeUndefined();
 });
 it("cache-only reads reviewed same-origin revision keys, never fetches missing or ambiguous entries",async()=>{
  const {manualFigure,cachedManualFigure}=await import("../lib/manual-figures");
  const {vi}=await import("vitest");
  const figure=manualFigure("new-product")!;
  const uri="https://pos.neglegere.com"+figure.src;
  const good=new Request(uri+"?__SW_REVISION__=1"),old=new Request(uri+"?__SW_REVISION__=0");
  const keys=vi.fn(async()=>[good]),match=vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{"Content-Type":"image/webp"}})),fetch=vi.fn();
  try{
   vi.stubGlobal("location",{href:"https://pos.neglegere.com/help",origin:"https://pos.neglegere.com"});
   vi.stubGlobal("caches",{keys:async()=>["precache"],open:async()=>({keys,match})});
   vi.stubGlobal("fetch",fetch);
   expect((await cachedManualFigure(figure))?.size).toBe(3);
   expect(keys).toHaveBeenCalledWith(uri,{ignoreSearch:true});
   expect(match).toHaveBeenCalledWith(good);
   expect(await cachedManualFigure({...figure,src:"https://outside.invalid/photo.webp"})).toBeUndefined();
   keys.mockResolvedValueOnce([good,old]);
   expect(await cachedManualFigure(figure)).toBeUndefined();
   keys.mockResolvedValueOnce([]);
   expect(await cachedManualFigure(figure)).toBeUndefined();
   match.mockResolvedValueOnce(new Response("not an image",{headers:{"Content-Type":"text/html"}}));
   expect(await cachedManualFigure(figure)).toBeUndefined();
   expect(fetch).not.toHaveBeenCalled();
  }finally{vi.unstubAllGlobals();}
 });
});
