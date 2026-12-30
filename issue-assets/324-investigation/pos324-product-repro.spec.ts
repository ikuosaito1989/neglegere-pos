import {existsSync,statSync} from "node:fs";
import {resolve} from "node:path";
import {test,expect,type Page} from "@playwright/test";
import {emptyStoreProfile} from "../lib/store-profile-model";

test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
type P={id:string;name:string;price:number;stock:number|null;taxRate:number;category:string;createdAt:number;updatedAt:number;productNumber?:number};
async function fixture(page:Page){
  const context=page.context(),store={id:crypto.randomUUID(),name:"合成試験店舗",role:"owner"};
  const rows=new Map<string,P>();let version=1,profileReads=0,productWrites=0;
  let profileGate:Promise<void>|undefined;
  let lost:"before"|"after"|undefined;
  const sent:string[]=[];
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("**/*",route=>{const u=new URL(route.request().url());if(u.hostname==="neglegere.com")return route.fallback(); if(u.hostname!=="localhost"&&u.hostname!=="127.0.0.1")return route.abort();const relative=decodeURIComponent(u.pathname);const file=resolve(relative==="/"?".next/server/app/index.html":relative.startsWith("/_next/static/")?".next"+relative.slice(6):"public"+relative);if(!existsSync(file)||!statSync(file).isFile())return route.fulfill({status:404,body:"not found"});return route.fulfill({path:file})});
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"}});
    const {action,payload}=route.request().postDataJSON();const headers={"access-control-allow-origin":"*"};
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,storeProfiles:true,offlineCheckout:true,deltaSync:true}});
    if(action==="storeProfile"){
      profileReads++;await profileGate;
      return route.fulfill({headers,json:{name:store.name,revision:0,profile:emptyStoreProfile}});
    }
    if(action==="product"){
      productWrites++;sent.push(payload.item.id);
      const verdict=lost;lost=undefined;
      if(verdict==="before")return route.abort();
      if(!payload.edit&&[...rows.values()].some(item=>item.name===payload.item.name))return route.fulfill({headers,status:409,json:{error:"同じ名前の商品が登録済みです"}});
      const p={...payload.item,updatedAt:Date.now()+1,productNumber:rows.get(payload.item.id)?.productNumber??rows.size+1};rows.set(p.id,p);version++;
      if(verdict==="after")return route.abort();
      return route.fulfill({headers,json:{product:p,image:null,version}});
    }
    if(action==="read"){
      const cursor="v"+version,products=payload.cursor===cursor?[]:[...rows.values()];
      return route.fulfill({headers,json:{role:"owner",version,cursor,serverTime:Date.now(),...(payload.cursor?{delta:true}:{}),data:{products},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}});
    }
    throw Error("Unexpected fixture action: "+action);
  });
  await page.goto("/");await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled({timeout:25000});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  return {store,button,rows,sent,get profileReads(){return profileReads},get productWrites(){return productWrites},delayProfile(){let release!:()=>void;profileGate=new Promise<void>(r=>release=r);return ()=>{profileGate=undefined;release()};},lose(kind:"before"|"after"){lost=kind;},changeProduct(){const row=[...rows.values()][0];if(!row)throw Error("No product");rows.set(row.id,{...row,price:777,updatedAt:row.updatedAt+1});version++;}};
}


test("共有の写真なし新規商品2件と同名拒否の直後一覧更新", async ({page})=>{
 test.setTimeout(60000);
 const f=await fixture(page);
 await f.button("商品").click();
 const read = async()=>page.evaluate(id=>new Promise<string[]>((res,rej)=>{
  const req=indexedDB.open("neglegere-pos-remote-"+id);req.onerror=()=>rej(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction("products"),r=tx.objectStore("products").getAll();tx.oncomplete=()=>{res(r.result.map(p=>p.name));db.close()};tx.onerror=()=>rej(tx.error)}
 }),f.store.id);
 const make = async(name:string) =>{
   await f.button("商品を登録").click();await page.getByLabel("商品名").fill(name);await page.getByLabel("価格（円）").fill("150");await f.button("保存する").click();
 };
 for(let n=1;n<=3;n++){
  const name="合成新規商品"+n;
  await make(name);
  await expect.poll(()=>f.rows.size).toBe(n);
  await expect.poll(read).toContain(name);
  await expect(f.button("商品を登録")).toBeVisible();
  await expect(page.getByText(name,{exact:true})).toBeVisible({timeout:5000});
  console.log(JSON.stringify({name,server:f.rows.size,local:await read(),visible:true}));
 }
 await make("合成新規商品1");
 await expect.poll(()=>f.productWrites).toBe(4);
 await expect(page.getByText("同じ名前の商品が登録済みです",{exact:true})).toBeVisible({timeout:10000}); console.log("duplicate rejected with expected message",await read());
 expect(f.rows.size).toBe(3);
});
