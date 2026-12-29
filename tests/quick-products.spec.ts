import {test,expect,type Page} from "@playwright/test";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const tiles=(page:Page)=>page.getByRole("group",{name:"売れ筋商品"}).getByRole("button");
async function seed(page:Page){
 await page.goto("/");
 await expect(button(page,"商品一覧から追加")).toBeEnabled();
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const tx=req.result.transaction(["products","sales","saleItems"],"readwrite");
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
 await button(page,"商品一覧から追加").click();
 await page.getByRole("button",{name:/固定商品を編集/}).click();
 await page.getByRole("button",{name:/バナナ.*固定/}).click();
 await button(page,"固定を保存").click();
 await button(page,"戻る").click();
 await expect(tiles(page).locator("b")).toHaveText(["バナナ","りんご","みかん"]);
 expect(writes).toBe(0);
 await tiles(page).first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("バナナ");
});
