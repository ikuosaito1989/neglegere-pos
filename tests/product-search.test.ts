import { describe, expect, it } from "vitest";
import {createProductSearch, createTextSearch, normalizeSearchText} from "../lib/product-search";

const products = [
  {id:"P0000000000000001", name:"白いマグカップ", category:"食器", productNumber:1, scanCode:"4901234567890", memo:"秘密の単語"},
  {id:"P0000000000000002", name:"しろいマグカップ", category:"食器", productNumber:2, scanCode:"CUSTOM-02"},
  {id:"P0000000000000003", name:"マグカプ", category:"雑貨", productNumber:3},
  {id:"P0000000000000004", name:"マグカプ大", category:"台所", productNumber:4},
  {id:"P0000000000000005", name:"キャンディー　Ｌ", category:"お菓子", productNumber:5},
  {id:"P0000000000000006", name:"アメ２", category:"お菓子", productNumber:6},
  {id:"P0000000000000007", name:"マグカップ500ml", category:"食器", productNumber:7},
];

describe("local scoped product search", () => {
  const search = createProductSearch(products);
  const names = (query: string) => search.search(query).map(p => p.name);
  it("normalizes width, case, kana and whitespace without modifying rows", () => {
    expect(normalizeSearchText("  ｷｬﾝﾃﾞｨｰ　Ｌ ")).toBe("きゃんでぃー l");
    expect(names("ｷｬﾝﾃﾞｨｰ l")).toEqual(["キャンディー　Ｌ"]);
    expect(names("あめ2")).toEqual(["アメ２"]);
    expect(search.search("")).toEqual(products);
    expect(search.search("   ")).toEqual(products);
    expect(search.search("食器")[0]).toBe(products[0]);
  });
  it("orders exact then prefix then partial then strict one edit matches", () => {
    const result = search.searchGroups("まぐかぷ");
    expect(result[0]).toEqual([products[2]]);
    expect(result[1]).toEqual([products[3]]);
    expect(result[3]).toContain(products[1]);
    expect(names("しろいマグカプ")).toContain("しろいマグカップ");
    expect(names("しろいマグカッツ")).toContain("しろいマグカップ");
    expect(names("しろいマグカッププ")).toContain("しろいマグカップ");
  });
  it("preserves raw and formatted number aliases, case/width and code partial matching", () => {
    expect(search.search("Ｎｏ．００１")[0]).toBe(products[0]);
    expect(search.search("No.1")[0]).toBe(products[0]);
    expect(search.search("4901234567890")).toEqual([products[0]]);
    expect(search.search("49012345")).toEqual([products[0]]);
    expect(search.search("p0000000000000001")).toEqual([products[0]]);
    expect(search.search("ｃｕｓｔｏｍ-０２")).toEqual([products[1]]);
    expect(search.search("CUSTOM-03")).toEqual([]);
    expect(search.search("4901234567891")).toEqual([]);
  });
  it("never fuzzy-matches short, numeric, size, code, memo typos or punctuation", () => {
    expect(search.search("マグ")[0]).toBe(products[2]);
    expect(search.searchGroups("マグ")[3]).toEqual([]);
    expect(search.search("マグカップ600ml")).toEqual([]);
    expect(search.search("秘密の単語")).toEqual([products[0]]);
    expect(search.search("秘密の単")).toEqual([products[0]]);
    expect(search.search("秘密の単悟")).toEqual([]);
    expect(search.search("😺!?")).toEqual([]);
    expect(search.search("ZZZZ")).toEqual([]);
  });
  it("preserves individual scoped snapshots, removal and identity", () => {
    const other = createProductSearch([{...products[0], name:"他店舗限定品"}]);
    expect(search.search("他店舗限定品")).toEqual([]);
    expect(other.search("白いマグカップ")).toEqual([]);
    const edited = {...products[0], name:"新しい商品"};
    const next = createProductSearch([edited]);
    expect(next.search("白いマグカップ")).toEqual([]);
    expect(next.search("新しい商品")[0]).toBe(edited);
    expect(createProductSearch([]).search("食器")).toEqual([]);
  });
  it("searches text-only caller scope including long Japanese fields and punctuation literals", () => {
    const rows = [{title:"商品の登録方法"}, {title:"返金済みの商品は売上履歴で確認できます。"}, {title:"中国語🙂"}];
    const s = createTextSearch(rows, r => [r.title]);
    expect(s.search("しょうひん")).toEqual([]); // script normalization is not kanji reading
    expect(s.search("登録方方")).toContain(rows[0]);
    expect(s.search("返金済みの商品は売上履歴")).toContain(rows[1]);
    expect(s.search("🙂")).toEqual([rows[2]]);
    expect(s.search("返金済みの商店は売上履歴")).toContain(rows[1]);
  });
  it("returns literal matches across all 10,000 synthetic rows without result cap", () => {
    const rows = Array.from({length:10000}, (_, i) => ({
      id:"P" + i.toString(16).padStart(16, "0"), productNumber:i+1,
      name:"テスト商品" + i + "コーヒー", category:"飲料"
    }));
    const many = createProductSearch(rows);
    expect(many.search("飲料")).toHaveLength(10000);
    expect(many.search("No.10000")[0]).toBe(rows[9999]);
    expect(many.search("テスト商品9999コーヒー")[0]).toBe(rows[9999]);
    expect(many.search("コーヒ")).toHaveLength(10000);
  });
});

import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {aliasesFor,deriveReading,parseReadingDictionary} from "../lib/product-readings";
describe("offline dictionary-backed kana aliases",()=>{
 const dictionary=parseReadingDictionary(gunzipSync(readFileSync("public/readings/ipadic-readings-v1.txt.gz")).toString("utf8"));
 it("finds attested readings with literal priorities and rejects stale source names",()=>{
   const names=["靴下","牛乳","抹茶","運動靴","冷凍うどん","焼きそば","紅茶","和菓子","食パン","米粉","水筒","色鉛筆","乾電池","絵本"];
   const rows=names.map((name,i)=>({name,id:String(i),category:"商品",productNumber:i+1}));
   const aliases=new Map(rows.map(p=>[p.id,deriveReading(p,dictionary)]));
   const search=createProductSearch(rows,p=>aliasesFor(p,aliases));
   let found=0;const misses:string[]=[];
   for(const [i,q] of ["くつした","ぎゅうにゅう","まっちゃ","うんどうぐつ","れいとううどん","やきそば","こうちゃ","わがし","しょくぱん","こめこ","すいとう","いろえんぴつ","かんでんち","えほん"].entries()){
     if(search.search(q).includes(rows[i]))found++;else misses.push(rows[i].name);
     if(i<3)expect(search.search(q),q).toContain(rows[i]);
   }
   console.log("kana precision sample",JSON.stringify({found,total:names.length,misses}));
   expect(found).toBeGreaterThanOrEqual(10);
   for(const q of ["く","くつ","クツシタ"])expect(search.search(q)).toContain(rows[0]);
   const literal={id:"literal",name:"くつした",category:"商品",productNumber:99};
   const scoring=createProductSearch([rows[0],literal],p=>aliasesFor(p,aliases));
   expect(scoring.search("くつした")).toEqual([literal,rows[0]]);
   expect(aliasesFor({...rows[0],name:"手袋"},aliases)).toEqual([]);
   expect(aliasesFor({...rows[0],category:"別の分類"},aliases)).toEqual([]);
   expect(search.search("No.1")[0]).toBe(rows[0]);
 });
 it("measures synthetic 1/10k/100k derivation and search, keeps exact IDs",()=>{
   for(const n of [1,10000,100000]){
     const rows=Array.from({length:n},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:i===n-1?"靴下":"合成商品 "+i,category:"日用品",productNumber:i+1}));
     const start=performance.now(),memo=new Map<string,string[]>();
     const aliases=new Map(rows.map(p=>[p.id,deriveReading(p,dictionary,memo)]));
     const derived=performance.now(),search=createProductSearch(rows,p=>aliasesFor(p,aliases));
     const indexed=performance.now();
     expect(search.search("くつした")).toContain(rows[n-1]);
     const searched=performance.now();
     expect(search.search(rows[n-1].id)[0]).toBe(rows[n-1]);
     console.log("kana benchmark",JSON.stringify({rows:n,deriveMs:Math.round(derived-start),indexMs:Math.round(indexed-derived),kanaQueryMs:Math.round(searched-indexed)}));
   }
 },30000);
});

import {relatedProducts,semanticQueryAllowed,semanticText,semanticVector} from "../lib/product-semantic";
describe("local semantic product candidates",()=>{
 it("keeps strict codes out, omits private memo and returns only current eligible products",()=>{
   const rows=[{id:"A",name:"コーヒー",category:"飲料",memo:"個人の氏名",scanCode:"4901234567890",productNumber:1},{id:"B",name:"クッキー",category:"食品",memo:"秘匿"}];
   expect(semanticText(rows[0])).toBe("コーヒー。飲料");
   expect(semanticQueryAllowed("飲み物",rows)).toBe(true);
   for(const q of ["4901234","No.1","CUSTOM-01","1","A","コ","😺","4５６","コーヒー2"])expect(semanticQueryAllowed(q,rows)).toBe(false);
   const q=semanticVector([1,...Array(255).fill(0)])!;
   const near=semanticVector([.9,Math.sqrt(.19),...Array(254).fill(0)])!;
   const far=semanticVector([.4,Math.sqrt(.84),...Array(254).fill(0)])!;
   const map=new Map([[semanticText(rows[0]),near],[semanticText(rows[1]),far]]);
   expect(relatedProducts(rows,new Set(),map,q)).toEqual([rows[0]]);
   expect(relatedProducts(rows,new Set(["A"]),map,q)).toEqual([]);
   expect(relatedProducts([{...rows[0],name:"靴下"}],new Set(),map,q)).toEqual([]);
   expect(relatedProducts([{...rows[0],deleted:true}],new Set(),map,q)).toEqual([]);
   expect(relatedProducts([rows[1]],new Set(),map,q)).toEqual([]);
   expect(semanticVector(Array(256).fill(0))).toBeUndefined();
   expect(semanticVector(Array(256).fill(NaN))).toBeUndefined();
 });
 it("keeps exact code first even when a product memo or name matches",()=>{
   const rows=[{id:"1",name:"4901234567890",category:"",memo:"abc"},{id:"2",name:"商品",category:"",scanCode:"4901234567890"}];
   expect(createProductSearch(rows).search("4901234567890")[0]).toBe(rows[1]);
 });
});
