import {test,expect,type Page} from "@playwright/test";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const tiles=(page:Page)=>page.getByRole("group",{name:"売れ筋商品"}).getByRole("button");
async function seed(page:Page){
 await page.goto("/");
 await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction(["products","sales","saleItems","reportTotals","reportLedger"],"readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
   tx.oncomplete=()=>{req.result.close();resolve()};
   tx.onabort=()=>reject(tx.error);
   const now=Date.now();
   const products=["クッキー","マフィン","コーヒー","紅茶","紙袋"];
   products.forEach((name,i)=>tx.objectStore("products").put({id:"P"+String(i+1).padStart(16,"0"),productNumber:10001+i,name,price:[80,200,450,300,10][i],stock:i===2?1:null,category:"",taxRate:0,createdAt:now-10000+i,updatedAt:now}));
   tx.objectStore("sales").put({id:"demo-sale",createdAt:now,updatedAt:now,total:100,paid:100,discount:0,method:"現金",void:false});
   [3,2,4].forEach((p,i)=>tx.objectStore("saleItems").put({id:"line"+i,saleId:"demo-sale",productId:"P"+String(p).padStart(16,"0"),name:products[p-1],taxRate:0,price:100,quantity:[10,8,5][i],net:100,tracked:false,createdAt:now,updatedAt:now}));
  };
 }));
 await page.reload();
 await expect(tiles(page)).toHaveCount(3);
}
test("レジの売れ筋から即時追加・在庫制限・固定の順番変更と永続化",async({page})=>{
 await page.setViewportSize({width:375,height:667});
 await seed(page);
 await expect(tiles(page).locator("b")).toHaveText(["コーヒー","マフィン","紅茶"]);
 await expect(tiles(page).locator(".quick-tile-number")).toHaveText(["No.10003","No.10002","No.10004"]);
 await expect(tiles(page).locator("img")).toHaveCount(0);
 await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeVisible();
 await tiles(page).first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("コーヒー");
 await expect(tiles(page).first()).toBeDisabled();
 await expect(tiles(page).locator("b")).toHaveText(["コーヒー","マフィン","紅茶"]);
 await button(page,"商品一覧から追加").click();
 await page.getByRole("button",{name:/固定商品を編集/}).click();
 await page.getByRole("button",{name:/クッキー.*固定/}).click();
 await page.getByRole("button",{name:/紙袋.*固定/}).click();
 await page.getByRole("button",{name:/マフィン.*固定/}).click();
 await expect(page.getByRole("button",{name:/紅茶.*固定/})).toBeDisabled();
 await button(page,"紙袋を上へ").click();
 await button(page,"マフィンの固定を解除").click();
 await button(page,"固定を保存").click();
 await expect(page.getByText("固定商品を保存しました")).toBeVisible();
 await button(page,"戻る").click();
 // Already in cart but the ordering intentionally changes only on explicit save.
 await expect(tiles(page).locator("b")).toHaveText(["紙袋","クッキー","コーヒー"]);
 await page.reload();
 await expect(tiles(page).locator("b")).toHaveText(["紙袋","クッキー","コーヒー"]);
 await expect(tiles(page).last()).toBeDisabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
test("固定商品と売れ筋が異なるローカル店舗へ漏れない",async({page})=>{
 await seed(page);
 await button(page,"商品一覧から追加").click();
 await page.getByRole("button",{name:/固定商品を編集/}).click();
 await page.getByRole("button",{name:/紙袋.*固定/}).click();
 await button(page,"固定を保存").click();
 await button(page,"戻る").click();
 await expect(tiles(page).locator("b")).toHaveText(["紙袋","コーヒー","マフィン"]);
 await page.evaluate(()=>{
  const id="71f7fa7d-acf1-49d9-9df6-c11ce54ba680";
  localStorage.setItem("neglegere-pos:shop:"+id,JSON.stringify({id,name:"検証支店"}));
  localStorage.setItem("neglegere-pos:active",id);
 });
 await page.reload();
 await expect(page.locator(".shop-select")).toContainText("検証支店");
 await expect(button(page,"商品一覧から追加")).toBeEnabled();
 await expect(tiles(page)).toHaveCount(0);
 await page.evaluate(()=>localStorage.setItem("neglegere-pos:active","default"));
 await page.reload();
 await expect(tiles(page).locator("b")).toHaveText(["紙袋","コーヒー","マフィン"]);
});
test("商品削除・価格変更が表示後に起きても古い情報で追加しない",async({page})=>{
 await seed(page);
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction("products","readwrite");
   tx.oncomplete=()=>{req.result.close();resolve()};
   tx.onabort=()=>reject(tx.error);
   const table=tx.objectStore("products"),get=table.get("P0000000000000003");
   get.onsuccess=()=>table.put({...get.result,deleted:true});
   const changed=table.get("P0000000000000002");
   changed.onsuccess=()=>table.put({...changed.result,price:999});
  };
 }));
 // Raw IndexedDB mutation intentionally does not invalidate the current React
 // snapshot. The protected cart transaction must still reject the deleted row.
 await tiles(page).first().click();
 await expect(page.getByText("商品が変更されました。商品一覧を確認してください")).toBeVisible();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("カートは空です");
 await tiles(page).nth(1).click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("カートは空です");
});

test("共有レジのみは売上が配布されなくても登録順と手動固定で使える",async({page})=>{
 const store={id:crypto.randomUUID(),name:"権限検証店舗",role:"cashier"};
 const products=["りんご","みかん","ぶどう","バナナ"].map((name,i)=>({id:"P"+String(i+1).padStart(16,"0"),productNumber:10001+i,name,price:100,stock:null,category:"",taxRate:0,createdAt:i+1,updatedAt:9}));
 let writes=0;
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64))},store.id);
 await page.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"}});
  const{action,store:target}=route.request().postDataJSON();
  expect(target).toBe(store.id);
  let json:unknown={};
  if(action==="account")json={owner:false,stores:[store],members:[],invitations:[]};
  else if(action==="read")json={role:"cashier",version:1,data:{products,sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}};
  else writes++;
  await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
 });
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText("権限検証店舗");
 await expect(tiles(page).locator("b")).toHaveText(["りんご","みかん","ぶどう"]);
 await expect(tiles(page).locator(".quick-tile-number")).toHaveText(["No.10001","No.10002","No.10003"]);
 await expect(tiles(page).locator("img")).toHaveCount(0);
 for(const width of [320,375]){await page.setViewportSize({width,height:667});const rows=await tiles(page).evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {y:r.y,height:r.height,name:node.querySelector("b")!.getBoundingClientRect().height}}));expect(rows.every(row=>row.y===rows[0].y&&row.height===rows[0].height&&row.name<=15.5)).toBeTruthy();expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);}
 await button(page,"商品一覧から追加").click();
 await page.getByRole("button",{name:/固定商品を編集/}).click();
 await page.getByRole("button",{name:/バナナ.*固定/}).click();
 await button(page,"固定を保存").click();
 await button(page,"戻る").click();
 await expect(tiles(page).locator("b")).toHaveText(["バナナ","りんご","みかん"]);
 await expect(tiles(page).locator(".quick-tile-number")).toHaveText(["No.10004","No.10001","No.10002"]);
 expect(writes).toBe(0);
 await tiles(page).first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("バナナ");
});

test("レジの初回・再入場は1万件でも実写真と番号付き売れ筋を安定表示し、読取失敗で形を変えない",async({page},info)=>{
 test.setTimeout(120000);
 await page.setViewportSize({width:375,height:667});
 // Collect only painted layouts: never a list-only card before the 3 tiles.
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,"standalone",{get:()=>true});
  const state=window as unknown as {quickFrames:number[][]};
  state.quickFrames=[];
  function trace(){
   const card=document.querySelector("main[aria-label='レジ'] .quick-products-card");
   if(card){const rect=card.getBoundingClientRect();state.quickFrames.push([card.querySelectorAll(".quick-product-tile").length,Math.round(rect.height)]);}
   requestAnimationFrame(trace);
  }
  requestAnimationFrame(trace);
 });
 await page.goto("/");
 await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction(["products","sales","saleItems","productImages","reportTotals","reportLedger"],"readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
   tx.oncomplete=()=>{req.result.close();resolve()};
   tx.onabort=()=>reject(tx.error);
   const now=Date.now();
   const names=["クッキー","ミニポーチ","コーヒー"];
   const key=(i:number)=>"P"+String(i+1).padStart(16,"0");
   for(let i=0;i<10000;i++)tx.objectStore("products").put({id:key(i),productNumber:10001+i,name:names[i]??("合成商品"+i),price:[150,500,300][i]??100,stock:null,category:"",taxRate:0,createdAt:now-10000+i,updatedAt:now});
   const canv=document.createElement("canvas");canv.width=96;canv.height=96;
   const ctx=canv.getContext("2d")!;
   ctx.fillStyle="#fbf0db";ctx.fillRect(0,0,96,96);ctx.font="64px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
   ctx.fillText("🍪",48,49);
   tx.objectStore("productImages").put({id:key(0),src:canv.toDataURL("image/jpeg"),createdAt:now,updatedAt:now});
   ctx.fillStyle="#e0eadd";ctx.fillRect(0,0,96,96);ctx.fillStyle="#875b3f";ctx.fillRect(14,29,67,51);ctx.strokeStyle="#875b3f";ctx.lineWidth=7;ctx.beginPath();ctx.arc(48,28,19,Math.PI,0);ctx.stroke();
   tx.objectStore("productImages").put({id:key(1),src:canv.toDataURL("image/jpeg"),createdAt:now,updatedAt:now});
   // A deliberately invalid JPEG proves that a failed decode cannot enlarge the tile.
   tx.objectStore("productImages").put({id:key(2),src:"data:image/jpeg;base64,AAAA",createdAt:now,updatedAt:now});
   tx.objectStore("sales").put({id:"quick-large-sale",createdAt:now,updatedAt:now,total:100,paid:100,discount:0,method:"現金",void:false});
   for(let i=0;i<3;i++)tx.objectStore("saleItems").put({id:"rank"+i,saleId:"quick-large-sale",productId:key(i),name:names[i],taxRate:0,price:100,quantity:10-i,net:100,tracked:false,createdAt:now,updatedAt:now});
  };
 }));
 await page.reload();
 await expect(tiles(page).locator("b")).toHaveText(["クッキー","ミニポーチ","コーヒー"],{timeout:20000});
 await expect(tiles(page).locator(".quick-tile-number")).toHaveText(["No.10001","No.10002","No.10003"]);
 await expect(tiles(page).locator("img")).toHaveCount(2);
 await expect(tiles(page).last().locator(".quick-tile-thumb svg")).toBeVisible();
 await expect.poll(()=>tiles(page).locator("img").evaluateAll(imgs=>imgs.every(img=>img instanceof HTMLImageElement&&img.complete&&img.naturalWidth===96&&img.naturalHeight===96))).toBe(true);
 const frames=()=>page.evaluate(()=>(window as unknown as {quickFrames:number[][]}).quickFrames);
 // Wait for actual paint samples, rather than assuming a busy renderer
 // produces a frame in an arbitrary wall-clock 150ms.
 await expect.poll(async()=>(await frames()).length).toBeGreaterThan(0);
 expect((await frames()).every(frame=>frame[0]===3)).toBeTruthy();
 expect(Math.max(...(await frames()).map(frame=>frame[1]))-Math.min(...(await frames()).map(frame=>frame[1]))).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath("quick-photos-initial-375.png"),animations:"disabled"});
 await button(page,"商品").click();
 await expect(page.getByRole("main",{name:"商品"})).toBeVisible({timeout:35000});
 await page.evaluate(()=>{(window as unknown as {quickFrames:number[][]}).quickFrames=[]});
 const began=Date.now();
 await button(page,"レジ").click();
 await expect(tiles(page)).toHaveCount(3);
 console.log("10000件・準備済み再入場",Date.now()-began,"ms（操作待ち含む）");
 // Wait for actual paint samples, rather than assuming a busy renderer
 // produces a frame in an arbitrary wall-clock 150ms.
 await expect.poll(async()=>(await frames()).length).toBeGreaterThan(0);
 expect((await frames()).every(frame=>frame[0]===3)).toBeTruthy();
 await page.emulateMedia({colorScheme:"dark"});
 await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
 await expect(tiles(page).locator("img")).toHaveCount(2);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
 for(const width of [320,375]){
   await settledTileGeometry(page,width,667);
   await page.screenshot({path:info.outputPath("quick-photos-"+width+".png"),animations:"disabled"});
 }
 await page.emulateMedia({colorScheme:"light"});
 await expect(page.locator("html")).toHaveAttribute("data-theme","light");
 await page.screenshot({path:info.outputPath("quick-photos-375-light.png"),animations:"disabled"});
 // A stock/price-safe quick add and the original three positions still work.
 await tiles(page).first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("クッキー");
 await expect(tiles(page).locator("b")).toHaveText(["クッキー","ミニポーチ","コーヒー"]);
});

test("準備済みの共有売れ筋は通信断で即失効し、同じレジ画面で登録順へ戻る",async({page})=>{
 const store={id:crypto.randomUUID(),name:"合成共有店舗",role:"owner"};
 const now=Date.now();
 const products=["登録先","登録中","売れ筋最高","売れ筋次点"].map((name,i)=>({id:"P"+String(i+1).padStart(16,"0"),productNumber:10001+i,name,price:100,stock:null,category:"",taxRate:0,createdAt:i+1,updatedAt:9}));
 const sales=[{id:"rank-sale",createdAt:now,updatedAt:now,total:100,paid:100,discount:0,method:"現金",void:false}];
 const saleItems=[3,4].map((p,i)=>({id:"rank"+p,saleId:"rank-sale",productId:products[p-1].id,name:products[p-1].name,taxRate:0,price:100,quantity:10-i,net:100,tracked:false,createdAt:now,updatedAt:now}));
 let reachable=true,writes=0;
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64))},store.id);
 await page.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"}});
  if(!reachable)return route.abort("failed");
  const{action,store:target}=route.request().postDataJSON();expect(target).toBe(store.id);
  let json:unknown={};
  if(action==="account")json={owner:true,offlineCheckout:true,stores:[store],members:[],invitations:[]};
  else if(action==="read")json={role:"owner",version:1,offlineGrant:{actor:"quick-test-actor",issuedAt:now,expiresAt:now+600000,proofs:Object.fromEntries(products.map(p=>[p.id,"proof"]))},data:{products,sales,saleItems,categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
  else writes++;
  await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
 });
 await page.goto("/");
 await expect(tiles(page).locator("b")).toHaveText(["売れ筋最高","売れ筋次点","登録先"],{timeout:20000});
 // Simulate actual offline state without relying on the headless runner's
 // network toggling (the server route is synthetic and locally blocked).
 reachable=false;
 await page.evaluate(()=>{Object.defineProperty(navigator,"onLine",{configurable:true,get:()=>false});window.dispatchEvent(new Event("offline"))});
 await expect(tiles(page).locator("b")).toHaveText(["登録先","登録中","売れ筋最高"]);
 await expect(page.locator(".quick-products-heading")).toContainText("登録順・固定商品");
 await tiles(page).first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("登録先");
 expect(writes).toBe(0);
});


async function settledTileGeometry(page:Page,width:number,height:number){
 await page.setViewportSize({width,height});
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)});
 const geometry=await tiles(page).evaluateAll(nodes=>nodes.map(node=>{
  const r=node.getBoundingClientRect(),name=node.querySelector("b")!,number=node.querySelector(".quick-tile-number")!,price=node.querySelector(".quick-tile-price")!,photo=node.querySelector(".quick-tile-thumb")!.getBoundingClientRect();
  const nr=number.getBoundingClientRect(),pr=price.getBoundingClientRect(),title=name.getBoundingClientRect();
  const glyphs=(element:Element)=>{const range=document.createRange();range.selectNodeContents(element);return [...range.getClientRects()].map(x=>({left:x.left,right:x.right,top:x.top,bottom:x.bottom}));};
  const numberGlyphs=glyphs(number),priceGlyphs=glyphs(price);
  return {height:r.height,y:r.y,nameHeight:title.height,nameY:title.y-r.y,numberY:nr.y-r.y,priceY:pr.y-r.y,photoY:photo.y-r.y,photoFits:photo.width===24&&photo.height===24&&photo.right<=nr.left+1&&photo.bottom<=title.top+1,
   textStyle:getComputedStyle(name).textOverflow==="ellipsis"&&getComputedStyle(name).whiteSpace==="nowrap"&&getComputedStyle(name).marginTop==="4px"&&Number(getComputedStyle(name).fontWeight)>=700&&Number(getComputedStyle(number).fontWeight)===400&&Number(getComputedStyle(price).fontWeight)===400,
   plusFits:!!node.querySelector(".quick-tile-plus")&&node.querySelector(".quick-tile-plus")!.getBoundingClientRect().right<=r.right+1,
   numberWidth:number.clientWidth,numberScrollWidth:number.scrollWidth,numberHeight:number.clientHeight,numberScrollHeight:number.scrollHeight,
   numberFits:number.scrollWidth<=number.clientWidth+1&&number.scrollHeight<=number.clientHeight+1&&numberGlyphs.every(g=>g.left>=r.left-1&&g.right<=r.right+1&&g.bottom<=title.top+1),
   priceFits:price.scrollWidth<=price.clientWidth+1&&price.scrollHeight<=price.clientHeight+1&&priceGlyphs.every(g=>g.left>=pr.left-1&&g.right<=pr.right+1&&g.bottom<=r.bottom+1)
  };
 }));
 expect(geometry).toHaveLength(3);
 // Every number/price glyph remains within its own slot/card; names have one
 // physical line regardless of font metrics, and corresponding rows align.
 expect(geometry.every(row=>row.nameHeight<=15.5&&row.numberFits&&row.priceFits&&row.photoFits&&row.textStyle&&row.plusFits),JSON.stringify(geometry)).toBeTruthy();
 for(const row of geometry){
  expect(Math.abs(row.y-geometry[0].y)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.height-geometry[0].height)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.nameY-geometry[0].nameY)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.photoY-geometry[0].photoY)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.numberY-geometry[0].numberY)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.priceY-geometry[0].priceY)).toBeLessThanOrEqual(1);
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}
async function useWideCardFont(page:Page){
 // Linux distributions/CJK fallbacks and accessibility spacing have
 // different glyph widths. Use a wider fallback than our normal system font
 // to exercise actual wrapping, not an assumed fixed character width.
 return page.addStyleTag({content:".quick-products-grid .quick-product-tile{font-family:'DejaVu Sans Mono',monospace!important;letter-spacing:.75px!important}"});
}
test("長い商品名は末尾の三点リーダー、番号と大きな金額は省略せず小画面で判別できる",async({page},info)=>{
 await seed(page);
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction("products","readwrite"),table=tx.objectStore("products");
   tx.oncomplete=()=>{req.result.close();resolve()};tx.onabort=()=>reject(tx.error);
   for(const [n,suffix] of [[3,"500ml"],[2,"350ml"]] as const){const get=table.get("P"+String(n).padStart(16,"0"));get.onsuccess=()=>table.put({...get.result,name:"同じ名前のとても長い合成飲料"+suffix,price:98765432});}
   const legacy=table.get("P0000000000000004");legacy.onsuccess=()=>{const row=legacy.result;delete row.productNumber;table.put({...row,name:"一味"});};
  };
 }));
 await page.reload();
 await expect(tiles(page)).toHaveCount(3);
 await expect(tiles(page).first().locator("b")).toHaveText("同じ名前のとても長い合成飲料500ml");
 await expect(tiles(page).nth(1).locator("b")).toHaveText("同じ名前のとても長い合成飲料350ml");
 await expect(tiles(page).first()).toContainText("No.10003");
 await expect(tiles(page).nth(1)).toContainText("No.10002");
 // A genuinely unnumbered legacy record must never receive an invented No.
 await expect(tiles(page).last().locator("b")).toHaveText("一味");
 await expect(tiles(page).last().locator(".quick-tile-number")).toHaveText("");
 for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[844,390]]){
  await settledTileGeometry(page,width,height);
  for(const tile of [tiles(page).first(),tiles(page).nth(1)])await expect(tile.locator(".quick-tile-price")).toHaveText("¥98,765,432");
 }
 const wide=await useWideCardFont(page);
 for(const [width,height] of [[320,568],[375,667],[844,390]])await settledTileGeometry(page,width,height);
 await wide.evaluate(el=>{el.parentNode?.removeChild(el);});
 await page.setViewportSize({width:320,height:568});
 await page.screenshot({path:info.outputPath("quick-long-amount-320.png"),animations:"disabled"});
});

test("短い商品も実番号を表示し、割当上限の番号を切らない",async({page},info)=>{
 await seed(page);
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction("products","readwrite"),table=tx.objectStore("products");
   tx.oncomplete=()=>{req.result.close();resolve()};tx.onabort=()=>reject(tx.error);
   for(const [n,name,number,price] of [[3,"丸美屋 のりたま ふりかけ 大袋",10038,180],[2,"コカ・コーラ 1.5L",10020,200],[4,"一味",Number.MAX_SAFE_INTEGER,100]] as const){
    const get=table.get("P"+String(n).padStart(16,"0"));get.onsuccess=()=>table.put({...get.result,name,productNumber:number,price});
   }
  };
 }));
 await page.reload();
 await expect(tiles(page).locator(".quick-tile-number")).toHaveText(["No.10038","No.10020","No.9007199254740991"]);
 await expect(tiles(page).last().locator("b")).toHaveText("一味");
 for(const width of [320,375])await settledTileGeometry(page,width,667);
 const wide=await useWideCardFont(page);
 for(const width of [320,375])await settledTileGeometry(page,width,667);
 await wide.evaluate(el=>{el.parentNode?.removeChild(el);});
 await page.setViewportSize({width:375,height:667});
 await page.screenshot({path:info.outputPath("quick-number-375.png"),animations:"disabled"});
 await tiles(page).last().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("一味");
});
