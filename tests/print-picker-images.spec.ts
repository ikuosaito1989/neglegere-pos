import {test,expect,type Page} from "@playwright/test";
import sharp from "sharp";

test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const picker=(page:Page)=>page.getByRole("dialog",{name:"印刷する商品"});
const row=(page:Page,name:string)=>picker(page).locator(".print-picker-row").filter({has:page.getByText(name,{exact:true})});
async function jpeg(color:string){
 return "data:image/jpeg;base64,"+(await sharp({create:{width:64,height:64,channels:3,background:color}}).jpeg().toBuffer()).toString("base64");
}
async function geometry(page:Page,width:number){
 await page.setViewportSize({width,height:667});
 const dialog=picker(page),select=dialog.getByRole("button",{name:/表示対象をすべて選択/}),clear=dialog.getByRole("button",{name:/表示対象をすべて解除/});
 await expect(select).toHaveText("一括選択");await expect(clear).toHaveText("一括解除");
 const a=(await select.boundingBox())!,b=(await clear.boundingBox())!,count=(await dialog.locator(".print-picker-resultbar small").boundingBox())!;
 expect(Math.abs(a.width-b.width)).toBeLessThanOrEqual(1);
 expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(1);expect(a.height).toBeGreaterThanOrEqual(44);expect(b.height).toBeGreaterThanOrEqual(44);
 expect(a.x+a.width).toBeLessThan(b.x);expect(count.y+count.height).toBeLessThanOrEqual(a.y);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
 expect(await dialog.locator(".print-picker-compact").evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBeTruthy();
 const footer=(await dialog.getByRole("button",{name:"決定",exact:true}).boundingBox())!;
 expect(footer.y+footer.height).toBeLessThanOrEqual(667);
}
test("印刷選択では10,040件でも現在ページの登録写真を表示し、一括選択と解除を同幅に揃える",async({page},info)=>{
 test.setTimeout(120000);
 const origin=new URL(info.project.use.baseURL!).origin;
 await page.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(()=>{
  const audit={get:[] as string[],scan:0};Object.defineProperty(window,"printImageAudit",{value:audit});
  const get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(key){if(this.name==="productImages")audit.get.push(String(key));return get.call(this,key)};
  for(const key of ["getAll","openCursor"] as const){const original=IDBObjectStore.prototype[key] as (...args:unknown[])=>unknown;
   Object.defineProperty(IDBObjectStore.prototype,key,{configurable:true,writable:true,value:function(this:IDBObjectStore,...args:unknown[]){if(this.name==="productImages")audit.scan++;return original.apply(this,args)}});
  }
 });
 await page.goto("/");await button(page,"商品").click();
 const image=await jpeg("#a01820");
 await page.evaluate(src=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{
   const db=req.result,tx=db.transaction(["products","productImages"],"readwrite"),products=tx.objectStore("products"),photos=tx.objectStore("productImages");
   tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
   for(let i=1;i<=10040;i++){
    const id="P"+String(i).padStart(16,"0"),name=i===10040?"一味":i===10039?"ココットカップ":i===10038?"別の登録写真":"合成商品"+i,category=i>=10039?"めし":"雑貨";
    products.put({id,productNumber:i,name,price:100,stock:10,taxRate:0,category,createdAt:i,updatedAt:i});
    if(i===10040||i===10038||i===1)photos.put({id,src,createdAt:i,updatedAt:i});
   }
  };
 }),image);
 await page.reload();await button(page,"バーコード").click();
 await expect(button(page,"印刷する商品を選ぶ")).toBeEnabled({timeout:30000});
 await page.evaluate(()=>{const audit=(window as unknown as {printImageAudit:{get:string[];scan:number}}).printImageAudit;audit.get=[];audit.scan=0});
 await button(page,"印刷する商品を選ぶ").click();
 const dialog=picker(page);
 await expect(dialog.getByText("絞り込み結果 10,040件",{exact:true})).toBeVisible();
 await expect(dialog.locator(".print-picker-row")).toHaveCount(20);
 await expect(row(page,"一味").locator("img")).toHaveAttribute("src",image);
 await expect.poll(()=>row(page,"一味").locator("img").evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(64);
 await expect(row(page,"ココットカップ").locator(".print-picker-product-icon .lucide-package")).toBeVisible();
 const audit=await page.evaluate(()=>(window as unknown as {printImageAudit:{get:string[];scan:number}}).printImageAudit);
 expect(audit.scan).toBe(0);expect(new Set(audit.get).size).toBeLessThanOrEqual(20);expect(audit.get).not.toContain("P0000000000000001");
 await expect(dialog.getByRole("button",{name:/表示対象をすべて解除/})).toBeDisabled();
 for(const width of [320,375]){
  await geometry(page,width);
  const photo=(await row(page,"一味").locator("img").boundingBox())!;
  expect(photo.width).toBeGreaterThanOrEqual(32);expect(photo.height).toBeGreaterThanOrEqual(32);
  await expect(row(page,"ココットカップ").locator(".print-picker-product-icon .lucide-package")).toBeVisible();
  await page.screenshot({path:info.outputPath("print-picker-"+width+".png"),animations:"disabled"});
 }
 await dialog.getByLabel("別の登録写真の枚数").fill("3");
 await dialog.getByLabel("カテゴリーで絞り込む").selectOption("category:めし");
 await expect(dialog.getByText("絞り込み結果 2件",{exact:true})).toBeVisible();
 await dialog.getByLabel("一味の枚数").fill("2");
 await dialog.getByRole("button",{name:"表示対象をすべて選択（2件）",exact:true}).click();
 await expect(dialog.getByLabel("一味の枚数")).toHaveValue("2");
 await expect(dialog.getByLabel("ココットカップの枚数")).toHaveValue("1");
 await expect(dialog.locator(".print-picker-footer")).toContainText("3商品を選択中・6枚");
 await expect(dialog.getByRole("button",{name:/表示対象をすべて選択/})).toBeDisabled();
 await dialog.getByRole("button",{name:"表示対象をすべて解除（2件）",exact:true}).click();
 await expect(dialog.locator(".print-picker-footer")).toContainText("1商品を選択中・3枚");
 await dialog.getByLabel("カテゴリーで絞り込む").selectOption("all");
 await dialog.getByRole("button",{name:"選択済み（1）",exact:true}).click();
 await expect(dialog.locator(".print-picker-row")).toHaveCount(1);
 await expect(dialog.getByLabel("別の登録写真の枚数")).toHaveValue("3");
 await expect(row(page,"別の登録写真").locator("img")).toHaveAttribute("src",image);
 await dialog.getByRole("button",{name:"決定",exact:true}).click();
 await expect(page.locator(".print-picker-entry")).toContainText("1商品を選択中・3枚");
});

for(const webp of [false,true])test("共有店の印刷写真は認可済み画像の到着だけを観測し、旧セッションの画像は表示しない"+(webp?" WebP":" JPEG"),async({page,context},info)=>{
 test.setTimeout(90000);
 const origin=new URL(info.project.use.baseURL!).origin,store={id:crypto.randomUUID(),name:"検証印刷店",role:"owner"};
 const image=webp?"data:image/webp;base64,"+(await sharp({create:{width:64,height:64,channels:3,background:"#287a30"}}).webp().toBuffer()).toString("base64"):await jpeg("#287a30"),productId="P0000000000000001";
 const products=[{id:productId,name:"一味",productNumber:1,price:100,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:2},{id:"P0000000000000002",name:"写真なし",productNumber:2,price:200,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:1}];
 const ref={id:productId,createdAt:1,updatedAt:1};
 const header={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64))},store.id);
 let calls=0,release!:()=>void;const hold=new Promise<void>(r=>release=r);
 const summary={role:"owner",version:1,serverTime:Date.now(),cursor:"v1"};
 const collections:Record<string,object[]>={products,productImages:[ref],categories:[],sales:[],saleItems:[],paymentQrs:[],cashSessions:[],cashMovements:[]};
 let revoke=false;
 await context.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:header});
  const {action,payload,store:target}=route.request().postDataJSON();
  expect(target).toBe(store.id);
  let json:unknown;
  if(action==="account")json={owner:!revoke,deltaSync:true,stores:revoke?[]:[store],members:[],invitations:[]};
  else if(action==="productImage"){calls++;await hold;json={...ref,src:image};}
  else if(action==="read"&&payload?.snapshot?.complete)json={...summary,data:{}};
  else if(action==="read"&&payload?.snapshot){const {collection,offset}=payload.snapshot;const values=(collections[collection]??[]).slice(offset,offset+500);json={...summary,data:collection==="productImages"?{}:{[collection]:values},...(collection==="productImages"?{productImageRefs:values}:{})};}
  else if(action==="read"&&payload?.cursor)json={...summary,delta:true,data:{},deleted:{},productImageRefs:[]};
  else if(action==="read")json={...summary,data:{},snapshotPlan:{token:"plan",pageSize:500,collections:Object.fromEntries(Object.entries(collections).map(([k,v])=>[k,v.length]))}};
  else throw Error("unexpected action "+action);
  await route.fulfill({headers:header,json});
 });
 try{
  await page.goto("/");
  await expect(button(page,"バーコード")).toBeEnabled({timeout:30000});
  await expect.poll(()=>calls,{timeout:30000}).toBe(1);
  await button(page,"バーコード").click();await button(page,"印刷する商品を選ぶ").click();
  await expect(row(page,"一味").locator(".print-picker-photo-skeleton")).toBeVisible();
  await expect(row(page,"写真なし").locator(".print-picker-product-icon .lucide-package")).toBeVisible();
  release();
  await expect(row(page,"一味").locator("img")).toHaveAttribute("src",image,{timeout:30000});
  await expect.poll(()=>row(page,"一味").locator("img").evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(64);
  expect(calls).toBe(1);
  // Changing another tab's actor invalidates before any new scope can reuse
  // the old IndexedDB image, even for the same product ID.
  revoke=true;
  await page.evaluate(()=>{localStorage.setItem("pos.session","f".repeat(64));window.dispatchEvent(new StorageEvent("storage",{key:"pos.session",oldValue:"e".repeat(64),newValue:"f".repeat(64)}))});
  await expect(picker(page).locator("img")).toHaveCount(0);
 }finally{release();}
});
