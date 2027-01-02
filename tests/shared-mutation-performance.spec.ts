import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
import {createHash} from "node:crypto";
import QR from "qrcode";
import sharp from "sharp";
import type {Product,Photo} from "../lib/db";

for(const webp of [false,true])test("共有店舗の画像は未取得でも編集時に消さず、自己アップロードを再ダウンロードしない "+(webp?"WebP capability":"legacy API"),async({page,context})=>{
  test.setTimeout(120000);
  const store={id:crypto.randomUUID(),name:"合成試験店舗",role:"owner"};
  const stamp=Date.now()-1000;
  const ids=["P0000000000000001","P0000000000000002"];
  const rows=new Map<string,Product>(ids.map((id,i)=>[id,{id,name:"既存商品"+(i+1),category:"",price:100,stock:null,taxRate:0,createdAt:stamp,updatedAt:stamp,productNumber:i+1}]));
  let version=1;
  const jpeg="data:image/jpeg;base64,AAECAwQ=";
  const photos=new Map<string,Photo>(ids.map(id=>[id,{id,createdAt:stamp,updatedAt:stamp,src:jpeg}]));
  const payloads:{item:Product;src?:string;edit:boolean}[]=[];
  const singles:string[]=[];const batches:string[][]=[];
  let release!:()=>void;
  const pendingImages=new Promise<void>(r=>release=r);
  const grant={actor:"synthetic-actor",issuedAt:Date.now()-5000,expiresAt:Date.now()+600000};
  const hash=(s:string)=>createHash("sha256").update(Buffer.from(s.split(",")[1],"base64")).digest("hex");
  const meta=(p:Photo)=>({id:p.id,createdAt:p.createdAt,updatedAt:p.updatedAt,sha256:hash(p.src)});
  await context.route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,offlineCheckout:true,deltaSync:true,batchProductImages:true,...(webp?{productImageWebP:true}:{})}});
    if(action==="read"){
      const changed=payload?.cursor!=="v"+version,products=changed||payload?.forceProductIds?.length?[...rows.values()]:[];
      return route.fulfill({headers,json:{role:"owner",version,cursor:"v"+version,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products},productImageRefs:changed?[...photos.values()].map(meta):[],deleted:{},offlineGrant:{...grant,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}});
    }
    if(action==="productImagesBatch"){
      batches.push(payload.items.map((row:{id:string})=>row.id));
      await pendingImages;
      return route.fulfill({headers,json:{images:payload.items.map((row:{id:string})=>photos.get(row.id)).filter(Boolean),retry:[]}});
    }
    if(action==="productImage"){
      singles.push(payload.id);await pendingImages;
      return route.fulfill({headers,json:photos.get(payload.id)});
    }
    if(action==="product"){
      payloads.push(payload);
      const p:Product={...payload.item,updatedAt:Date.now()+version,productNumber:rows.get(payload.item.id)?.productNumber??rows.size+1};rows.set(p.id,p);version++;
      if(payload.src!==undefined){
        if(payload.src){photos.set(p.id,{id:p.id,createdAt:photos.get(p.id)?.createdAt??p.updatedAt,updatedAt:p.updatedAt,src:payload.src});}
        else photos.delete(p.id);
      }
      const photo=photos.get(p.id);
      return route.fulfill({headers,json:{product:p,image:photo?meta(photo):null,version}});
    }
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  try{
    await page.goto("/");
    await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
    await expect.poll(()=>batches.length).toBe(1);
    await button("商品").click();
    await expect(page.locator(".thumb.pos-skeleton")).toHaveCount(2);
    await page.getByText("既存商品1",{exact:true}).click();
    await page.getByLabel("価格（円）").fill("160");
    await button("保存する").click();
    await expect.poll(()=>payloads.length).toBe(1);
    expect(payloads[0]).not.toHaveProperty("src");
    expect(photos.has(ids[0])).toBe(true);
    await expect(button("商品を登録")).toBeVisible();
    release();
    // These fixture bytes are deliberately invalid JPEG; after the read and
    // decode attempt the error uses the usual icon, not a permanent skeleton.
    await expect(page.locator(".thumb.pos-skeleton")).toHaveCount(0);
    await expect(page.locator(".thumb.lucide-package")).toHaveCount(2);
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill("新規画像商品");
    await page.getByLabel("価格（円）").fill("150");
    await page.getByLabel("商品写真").setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic-image")});
    await expect(page.getByRole("img",{name:"商品画像プレビュー"})).toBeVisible();
    await button("保存する").click();
    await expect.poll(()=>payloads.length).toBe(2);
    const created=payloads[1].item.id;
    expect(payloads[1].src).toMatch(webp?/^data:image\/webp;base64,/:/^data:image\/jpeg;base64,/);
    const metaImage=await sharp(Buffer.from(payloads[1].src!.split(",")[1],"base64")).metadata();
    expect(Math.max(metaImage.width!,metaImage.height!)).toBeLessThanOrEqual(640);
    await expect(page.getByText("新規画像商品",{exact:true})).toBeVisible();
    await expect.poll(()=>page.evaluate(({id,created})=>new Promise<{pending:number,src:string}|null>((resolve,reject)=>{
      const request=indexedDB.open("neglegere-pos-remote-"+id);request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const db=request.result,tx=db.transaction(["sharedImageRefs","productImages"]),a=tx.objectStore("sharedImageRefs").get(created),b=tx.objectStore("productImages").get(created);tx.oncomplete=()=>{resolve(a.result&&b.result?{pending:a.result.pending,src:b.result.src}:null);db.close();};tx.onerror=()=>reject(tx.error);};
    }),{id:store.id,created})).toEqual({pending:0,src:payloads[1].src});
    await page.waitForTimeout(1000);
    expect([...singles,...batches.flat()]).not.toContain(created);
    expect(batches[0]).toEqual(ids);
  }finally{release();}
});

test("確定済み会計のローカル在庫更新後、背景差分が遅くても次の会計を完了できる",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"合成レジ店舗",role:"owner"};
  const product:Product={id:"P1234567890ABCDEF",name:"背景同期商品",price:100,taxRate:10,stock:2,category:"",createdAt:1,updatedAt:1};
  let version=1,deltaReads=0,stock=2;
  let release!:()=>void;const gate=new Promise<void>(r=>release=r);
  const grant={actor:"synthetic-actor",issuedAt:Date.now()-5000,expiresAt:Date.now()+600000,proofs:{[product.id]:"synthetic-proof"}};
  const rows:{sale:Record<string,unknown>;items:Record<string,unknown>[]}[]=[];
  const transactions=new Set<string>();
  await context.route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,offlineCheckout:true,deltaSync:true}});
    if(action==="read"){
      const currentVersion=version,productRow={...product,stock,updatedAt:version};
      const sales=rows.map(r=>r.sale),saleItems=rows.flatMap(r=>r.items);
      if(payload?.cursor){deltaReads++;await gate;}
      return route.fulfill({headers,json:{role:"owner",version:currentVersion,cursor:"v"+currentVersion,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products:[productRow],sales,saleItems},deleted:{},offlineGrant:grant}});
    }
    if(action==="checkout"){
      expect(payload.lines).toHaveLength(1);expect(payload.lines[0].quantity).toBe(1);
      if(transactions.has(payload.id))return route.fulfill({headers,json:{}});
      expect(stock).toBeGreaterThan(0);transactions.add(payload.id);stock--;version++;
      const sale={id:payload.id,total:100,paid:100,discount:0,method:"現金",cashPayment:true,void:false,createdAt:Date.now(),updatedAt:Date.now()};
      const items=[{id:payload.id+"-line",saleId:payload.id,productId:product.id,name:product.name,price:100,quantity:1,taxRate:10,tracked:true,net:100,createdAt:sale.createdAt,updatedAt:sale.updatedAt}];
      rows.push({sale,items});
      return route.fulfill({headers,json:{version,products:[{...product,stock,updatedAt:version}],sales:[sale],saleItems:items,cashSessions:[],cashMovements:[]}});
    }
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const checkout=async()=>{
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,product.name);
    await button("会計へ進む").click();
    await page.getByLabel("お預かり（円）").fill("100");
    await button("会計を完了").click();
    await expect(page.getByText(/会計完了/)).toBeVisible({timeout:20000});
  };
  try{
    await page.goto("/");
    await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
    await checkout();
    await expect.poll(()=>transactions.size).toBe(1);
    await expect.poll(()=>deltaReads,{timeout:20000}).toBeGreaterThan(1);
    // The first background request has timed out and a retry is now held. It
    // must still not take the exclusive shared store operation lock.
    await checkout();
    await expect.poll(()=>transactions.size).toBe(2);
    expect(stock).toBe(0);
    const cached=await page.evaluate(({id,productId})=>new Promise<{stock:number,sales:number,pending:number}>((resolve,reject)=>{
      const request=indexedDB.open("neglegere-pos-remote-"+id);request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const db=request.result,tx=db.transaction(["products","sales","pendingSales"]),a=tx.objectStore("products").get(productId),b=tx.objectStore("sales").count(),c=tx.objectStore("pendingSales").count();tx.oncomplete=()=>{resolve({stock:a.result.stock,sales:b.result,pending:c.result});db.close();};tx.onerror=()=>reject(tx.error);};
    }),{id:store.id,productId:product.id});
    expect(cached).toEqual({stock:0,sales:2,pending:0});
  }finally{release();}
});

test("決済QRの表示名だけの変更では画像を再送せず、確定済み元画像を保持する",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"合成決済店舗",role:"owner"};
  let version=1,source:{id:string;src:string;name:string;createdAt:number;updatedAt:number}|null=null;
  const payloads:Record<string,unknown>[]=[];
  const grant={actor:"synthetic-actor",issuedAt:Date.now()-5000,expiresAt:Date.now()+600000,proofs:{}};
  await context.route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],targetedPayment:true,offlineCheckout:true,deltaSync:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version,cursor:"v"+version,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products:[],paymentQrs:source?[source]:[]},deleted:{},offlineGrant:grant}});
    if(action==="payment"){
      payloads.push(payload.value);version++;
      const value=payload.value;
      const image=value.src??source?.src;if(!image)throw Error("Missing previous payment image");
      source={id:payload.id,name:value.name,src:image,createdAt:source?.createdAt??Date.now(),updatedAt:Date.now()+version};
      const {src,...metadata}=source;
      return route.fulfill({headers,json:{version,paymentQr:metadata,sourceSha256:createHash("sha256").update(Buffer.from(src.split(",")[1],"base64")).digest("hex")}});
    }
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  await button("設定").click();await button("決済方法").click();
  const name=page.getByLabel("表示名",{exact:true});
  await name.fill("合成決済");
  await page.locator('input[type=file]').setInputFiles({name:"qr-synthetic.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic not payment")});
  await expect(page.getByRole("img",{name:"合成決済の決済QRコード"})).toBeVisible();
  const src=await page.getByRole("img",{name:"合成決済の決済QRコード"}).getAttribute("src");
  await button("決済方法を保存").click();
  await expect(page.getByText("決済方法を保存しました",{exact:true})).toBeVisible();
  await expect.poll(()=>payloads.length).toBe(1);
  expect(payloads[0].src).toBe(src);
  await name.fill("合成決済・変更");
  await button("決済方法を保存").click();
  await expect.poll(()=>payloads.length).toBe(2);
  expect(payloads[1]).not.toHaveProperty("src");
  await expect(page.getByRole("img",{name:"合成決済・変更の決済QRコード"})).toHaveAttribute("src",src!);
});

test("署名期限更新ではキーセットのページ指定を保持し、売上履歴の全取得なしで旧署名を置換する",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"合成更新店舗",role:"owner"};
  const first={id:"P0000000000000001",name:"継続商品",price:100,stock:3,taxRate:0,category:"",createdAt:1,updatedAt:1};
  const second={...first,id:"P0000000000000002",name:"削除商品"};
  const priorSale={id:"prior-sale",total:100,paid:100,discount:0,method:"現金",void:false,createdAt:1,updatedAt:1};
  const oldGrant={actor:"actor",issuedAt:Date.now()-10000,expiresAt:Date.now()+55000,proofs:{}};
  const newGrant={actor:"actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}};
  let renewed=false,completed=0,fullRequests=0;
  const pageRequests:{token:string;collection:string;offset:number;afterId:string|null}[]=[];
  await context.route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],deltaSync:true,offlineCheckout:true,renewOfflineGrant:true,keysetSync:true}});
    expect(action).toBe("read");
    expect(payload.renewOfflineGrant).toBe(true);expect(payload.keysetSync).toBe(true);
    const renewal=payload.snapshot?.token==="renew"||(!payload.snapshot&&renewed&&payload.cursor==="v1");
    const version=renewal?2:1,grant=renewal?newGrant:oldGrant;
    const summary={role:"owner",version,cursor:"v"+version,serverTime:Date.now(),offlineGrant:grant,...(renewal?{delta:true,grantRenewed:true}:{})};
    if(payload.snapshot?.complete){
      if(renewal)completed++;
      return route.fulfill({headers,json:{...summary,data:{}}});
    }
    if(payload.snapshot){
      const task=payload.snapshot;pageRequests.push(task);
      const expectedAnchor=task.collection==="products"&&task.offset===1?"signed-anchor-"+task.token:null;
      expect(task.afterId).toBe(expectedAnchor);
      if(task.collection==="sales")return route.fulfill({headers,json:{...summary,data:{sales:[priorSale]}}});
      const row=task.offset===0?first:second;
      const deleted=renewal&&task.offset===1;
      return route.fulfill({headers,json:{...summary,data:{products:deleted?[]:[row]},...(deleted?{deleted:{products:[row.id]}}:{offlineGrant:{...grant,proofs:{[row.id]:renewal?"renewed-proof":"old-proof"}}})}});
    }
    if(payload.cursor==="v2")return route.fulfill({headers,json:{role:"owner",version:2,cursor:"v2",serverTime:Date.now(),offlineGrant:newGrant,delta:true,data:{}}});
    if(payload.cursor==="v1"&&!renewed)return route.fulfill({headers,json:{...summary,delta:true,data:{}}});
    if(!payload.cursor)fullRequests++;
    const token=renewal?"renew":"initial";
    const collections=renewal?{products:2,sales:0}:{products:2,sales:1};
    return route.fulfill({headers,json:{...summary,data:{},snapshotPlan:{token,pageSize:1,collections,pageAnchors:{products:[null,"signed-anchor-"+token],sales:renewal?[]:[null]},...(renewal?{delta:true,grantRenewed:true}:{})}}});
  });
  await page.goto("/");
  await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled({timeout:25000});
  expect(fullRequests).toBe(1);
  renewed=true;
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  await expect.poll(()=>completed,{timeout:20000}).toBe(1);
  await expect.poll(()=>page.evaluate(id=>new Promise<{proofs:{id:string;proof:string}[];sales:number;products:number;cursor:string}>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos-remote-"+id);request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{const db=request.result,tx=db.transaction(["sharedProofs","sales","products","sharedSync"]),a=tx.objectStore("sharedProofs").getAll(),b=tx.objectStore("sales").count(),c=tx.objectStore("products").count(),d=tx.objectStore("sharedSync").get("snapshot");
      tx.oncomplete=()=>{resolve({proofs:a.result,sales:b.result,products:c.result,cursor:d.result.cursor});db.close();};tx.onerror=()=>reject(tx.error);};
  }),store.id)).toEqual({proofs:[{id:first.id,proof:"renewed-proof"}],sales:1,products:1,cursor:"v2"});
  expect(fullRequests).toBe(1);
  expect(pageRequests.filter(req=>req.token==="renew").map(req=>req.collection)).toEqual(["products","products"]);
});
