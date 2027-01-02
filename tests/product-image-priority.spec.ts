import {test,expect} from "@playwright/test";
import sharp from "sharp";
import {createHash} from "node:crypto";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
test("共有画像は表示中の商品を優先し、既存バッチとキャッシュを再利用する",async({page,context},info)=>{
 test.setTimeout(90000);
 const origin=new URL(info.project.use.baseURL!).origin,store={id:crypto.randomUUID(),name:"画像優先検証店",role:"owner"};
 const ids=Array.from({length:48},(_,i)=>"P"+(i+1).toString(16).toUpperCase().padStart(16,"0"));
 const rows=ids.map((id,i)=>({id,name:"検証商品"+(i+1),productNumber:i+1,price:100,stock:null,taxRate:0,category:"",createdAt:1,updatedAt:i+1}));
 const bytes=await sharp({create:{width:64,height:64,channels:3,background:"#ad8c64"}}).webp().toBuffer();
 const src="data:image/webp;base64,"+bytes.toString("base64");
 const refs=ids.map(id=>({id,createdAt:1,updatedAt:1,sha256:createHash("sha256").update(bytes).digest("hex")}));
 const batches:string[][]=[],singles:string[]=[];
 let release!:()=>void; const hold=new Promise<void>(resolve=>release=resolve);
 const grant={actor:"image-priority-actor",issuedAt:Date.now()-1000,expiresAt:Date.now()+600000,proofs:{}};
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
 await context.route("https://neglegere.com/api/pos",async route=>{
   const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
   if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
   const {action,payload,store:target}=route.request().postDataJSON();
   expect(target).toBe(store.id);
   if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,offlineCheckout:true,deltaSync:true,batchProductImages:true,productImageWebP:true}});
   if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,cursor:"v1",serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:payload?.cursor?{}:{products:rows},productImageRefs:payload?.cursor?[]:refs,deleted:{},offlineGrant:grant}});
   if(action==="productImagesBatch"){
     const batch:string[]=payload.items.map((r:{id:string})=>r.id);batches.push(batch);
     if(batches.length===1)await hold;
     return route.fulfill({headers,json:{images:refs.filter(ref=>batch.includes(ref.id)).map(ref=>({...ref,src})),retry:[]}});
   }
   if(action==="productImage"){singles.push(payload.id);return route.fulfill({headers,json:{...refs.find(ref=>ref.id===payload.id),src}});}
   throw Error("unexpected action "+action);
 });
 try{
   await page.goto("/");
   await expect(page.getByRole("button",{name:"商品",exact:true})).toBeEnabled({timeout:30000});
   await expect.poll(()=>batches.length).toBe(1);
   await page.getByRole("button",{name:"商品",exact:true}).click();
   await expect(page.getByText("検証商品48",{exact:true})).toBeVisible();
   const visible=ids.slice(-20);
   expect(visible).not.toContain(batches[0][0]);
   release();
   await expect.poll(()=>batches.length,{timeout:30000}).toBe(Math.ceil(ids.length/4));
   expect(batches[1].every(id=>visible.includes(id))).toBe(true);
   expect(new Set(batches.flat()).size).toBe(ids.length);
   expect(singles).toEqual([]);
   await expect(page.locator("img.thumb").first()).toHaveAttribute("src",src);
   console.log("image batches",JSON.stringify({first:batches[0],next:batches[1],batches:batches.length,unique:new Set(batches.flat()).size,duplicate:batches.flat().length-new Set(batches.flat()).size,single:singles.length,bytes:bytes.length}));
 }finally{release();}
});
