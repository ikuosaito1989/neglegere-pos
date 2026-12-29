import {test,expect,type Page,type Locator} from "@playwright/test";

test.use({viewport:{width:375,height:667},deviceScaleFactor:2,hasTouch:true,isMobile:true,serviceWorkers:"block"});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const rootY=(page:Page)=>page.evaluate(()=>document.documentElement.hasAttribute("data-ios-standalone")?document.querySelector<HTMLElement>("body > main")!.scrollTop:window.scrollY);
const rootTop=(page:Page)=>expect.poll(()=>rootY(page)).toBeLessThanOrEqual(1);
const restored=(page:Page,top:number)=>expect.poll(async()=>Math.abs(await rootY(page)-top)).toBeLessThanOrEqual(3);
async function clickAt(page:Page,target:Locator) {
  await target.scrollIntoViewIfNeeded();
  const top=await rootY(page);
  await target.click();
  return top;
}
async function setup(page:Page,standalone:boolean) {
  await page.addInitScript(value=>{Object.defineProperty(navigator,"standalone",{value,configurable:true});},standalone);
  await page.route("**/*",route=>{const url=new URL(route.request().url());return url.hostname==="127.0.0.1"||url.hostname==="localhost"?route.continue():route.abort()});
  await page.emulateMedia({reducedMotion:standalone?"reduce":"no-preference",colorScheme:standalone?"dark":"light"});
}
async function seed(page:Page) {
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled();
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(["products","sales","saleItems"],"readwrite");
      tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>{db.close();reject(tx.error)};
      const now=Date.now();
      for(let i=1;i<=47;i++){
        const id="P"+String(i).padStart(16,"0");
        tx.objectStore("products").put({id,productNumber:i,name:"合成商品"+String(i).padStart(2,"0"),category:"食品",price:i,stock:null,taxRate:0,createdAt:now-i,updatedAt:now-i});
        const sale="合成会計"+i;
        tx.objectStore("sales").put({id:sale,createdAt:now-i*3600_000,updatedAt:now-i*3600_000,total:i,paid:i,method:"現金",discount:0,void:false});
        tx.objectStore("saleItems").put({id:"line"+i,saleId:sale,productId:id,name:"合成明細"+i,price:i,quantity:1,tracked:false,taxRate:0,net:i,createdAt:now-i*3600_000,updatedAt:now-i*3600_000});
      }
      for(let i=1;i<=24;i++)tx.objectStore("saleItems").put({id:"extra"+i,saleId:"合成会計1",productId:"P0000000000000001",name:"追加明細"+i,price:1,quantity:1,tracked:false,taxRate:0,net:1,createdAt:now,updatedAt:now});
    };
  }));
  await page.reload();
  await expect(button(page,"商品一覧から追加")).toBeEnabled();
}
async function checkPage(page:Page,group:Locator,pageNumber:string) {
  await expect(group).toContainText(pageNumber);
  const label=(await group.getAttribute("aria-label"))!.replace(/のページ切り替え$/,"の先頭");
  await expect.poll(()=>page.evaluate(label=>{
    const anchor=Array.from(document.querySelectorAll<HTMLElement>('[aria-label$="の先頭"]')).find(x=>x.getAttribute("aria-label")===label&&x.getClientRects().length);
    if(!anchor)return false;
    const box=anchor.getBoundingClientRect();
    return box.top>=-1&&box.top<innerHeight-100;
  },label)).toBe(true);
}
for(const standalone of [true,false])test(`ページ切替と新規/戻る位置は正しく分離する（${standalone?"PWA":"通常ブラウザ"}）`,async({page})=>{
  test.setTimeout(120000);
  await setup(page,standalone);
  await seed(page);
  await button(page,"売上").click();
  await rootTop(page);
  const all=page.getByRole("button",{name:/すべて見る（47件）/});
  const prior=await clickAt(page,all);
  expect(prior).toBeGreaterThan(100);
  await expect(page.getByRole("heading",{name:"売上履歴一覧"})).toBeVisible();
  await rootTop(page);
  const historic=page.getByRole("group",{name:"売上履歴のページ切り替え"});
  await historic.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,historic,"2 / 3 ページ");
  await historic.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,historic,"3 / 3 ページ");
  await expect(historic.getByRole("button",{name:"次へ"})).toBeDisabled();
  await historic.getByRole("button",{name:"前へ"}).click();
  await checkPage(page,historic,"2 / 3 ページ");
  await historic.getByRole("button",{name:"前へ"}).click();
  await checkPage(page,historic,"1 / 3 ページ");
  const sale=page.locator("main details:not(.shop-menu)").first();
  await sale.locator("summary").click();
  const lines=sale.getByRole("group",{name:"会計明細のページ切り替え"});
  await lines.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,lines,"2 / 2 ページ");
  await lines.getByRole("button",{name:"前へ"}).click();
  await checkPage(page,lines,"1 / 2 ページ");
  await button(page,"戻る").click();
  await expect(all).toHaveCount(1);
  await restored(page,prior);
  const details=page.getByRole("button",{name:"売上の詳細を見る"});
  const beforeDetail=await clickAt(page,details);
  await expect(page.getByRole("heading",{name:"売上の詳細",exact:true})).toBeVisible();
  await rootTop(page);
  await page.getByRole("combobox",{name:"集計方法"}).selectOption("商品別");
  const totals=page.getByRole("group",{name:"売上集計のページ切り替え"});
  await totals.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,totals,"2 / 3 ページ");
  await button(page,"戻る").click();
  await restored(page,beforeDetail);
  await button(page,"バーコード").click();
  await rootTop(page);
  const pick=button(page,"印刷する商品を選ぶ");
  await pick.scrollIntoViewIfNeeded();
  const printTop=await rootY(page);
  await pick.click();
  const dialog=page.getByRole("dialog",{name:"印刷する商品"});
  const inner=()=>dialog.locator(".print-picker-results").evaluate(el=>el.scrollTop);
  await dialog.getByRole("button",{name:"次へ",exact:true}).click();
  await expect(dialog).toContainText("2 / 3 ページ");
  await expect.poll(inner).toBeLessThanOrEqual(1);
  await dialog.getByRole("button",{name:"次へ",exact:true}).click();
  await expect(dialog).toContainText("3 / 3 ページ");
  await expect.poll(inner).toBeLessThanOrEqual(1);
  await dialog.getByRole("button",{name:"前へ",exact:true}).click();
  await expect.poll(inner).toBeLessThanOrEqual(1);
  await dialog.getByRole("button",{name:"決定",exact:true}).click();
  await expect(dialog).not.toBeVisible();
  await restored(page,printTop);
  // A new tab always starts at top; no earlier sales/print offset survives.
  await button(page,"設定").click();
  await rootTop(page);
  const backup=button(page,"バックアップ");
  const settingsTop=await clickAt(page,backup);
  await expect(page.getByRole("heading",{name:"バックアップ",exact:true})).toBeVisible();
  await rootTop(page);
  await button(page,"戻る").click();
  await restored(page,settingsTop);
  await button(page,"レジ").click();
  await rootTop(page);
  const manualTop=await clickAt(page,button(page,"商品一覧から追加"));
  await expect(page.getByRole("heading",{name:"商品一覧",exact:true})).toBeVisible();
  await rootTop(page);
  const productPaging=page.getByRole("group",{name:"商品一覧のページ切り替え"});
  await productPaging.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,productPaging,"2 / 3 ページ");
  await button(page,"戻る").click();
  await restored(page,manualTop);
});

test("招待発行・再発行とメンバー詳細は先頭で開き、戻ると履歴ページと位置を復元",async({page})=>{
  test.setTimeout(120000);
  await setup(page,true);
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"};
  const now=Date.now();
  const invitations=Array.from({length:47},(_,i)=>({id:crypto.randomUUID(),targets:JSON.stringify({[store.id]:"staff"}),expires:now+1800000-i*1000,consumed:0,revoked:0}));
  const members=Array.from({length:47},(_,i)=>({staff:crypto.randomUUID(),store:store.id,role:"staff",name:"合成スタッフ"+String(i+1).padStart(2,"0")}));
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,store:target}=route.request().postDataJSON();
    expect(target).toBe(store.id);
    let json:unknown;
    if(action==="account")json={owner:true,stores:[store],members,invitations};
    else if(action==="read")json={role:"owner",version:1,data:{products:[],sales:[],saleItems:[],productImages:[],categories:[],paymentQrs:[]}};
    else if(action==="invite")json={code:"MOCKA234",expires:now+1800000};
    else throw Error("Unexpected synthetic action "+action);
    await route.fulfill({json,headers});
  });
  await page.goto("/");
  await expect(button(page,"QR・バーコードをスキャン")).toBeEnabled();
  await button(page,"設定").click();
  await button(page,"スタッフ・招待").click();
  await rootTop(page);
  await page.getByRole("radio",{name:/スタッフ/}).check();
  const issueTop=await clickAt(page,button(page,"招待を発行"));
  expect(issueTop).toBeGreaterThan(0);
  await expect(page.getByRole("heading",{name:"スタッフを招待"}).first()).toBeVisible();
  await expect(page.getByAltText("招待QRコード")).toBeVisible();
  await rootTop(page);
  await button(page,"戻る").click();
  await expect(button(page,"招待を発行")).toBeVisible();
  await restored(page,issueTop);
  const historyTop=await clickAt(page,page.getByRole("button",{name:/すべて見る/}));
  await rootTop(page);
  const pagination=page.getByRole("group",{name:"招待履歴のページ切り替え"});
  await pagination.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,pagination,"2 / 3 ページ");
  const row=page.locator(".invite-history-row").nth(10);
  await row.getByRole("button",{name:"再発行",exact:true}).scrollIntoViewIfNeeded();
  const reissueTop=await rootY(page);
  expect(reissueTop).toBeGreaterThan(100);
  await row.getByRole("button",{name:"再発行",exact:true}).click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByAltText("招待QRコード")).toBeVisible();
  await rootTop(page);
  await button(page,"戻る").click();
  await expect(pagination).toContainText("2 / 3 ページ");
  await restored(page,reissueTop);
  await button(page,"戻る").click();
  await restored(page,historyTop);
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await rootTop(page);
  const staff=page.getByRole("group",{name:"店舗メンバーのページ切り替え"});
  await staff.getByRole("button",{name:"次へ"}).click();
  await checkPage(page,staff,"2 / 3 ページ");
  const member=page.getByRole("button",{name:/合成スタッフ30.*権限を編集/});
  const editTop=await clickAt(page,member);
  await expect(page.getByRole("heading",{name:"スタッフの権限編集"})).toBeVisible();
  await rootTop(page);
  await button(page,"戻る").click();
  await expect(staff).toContainText("2 / 3 ページ");
  await restored(page,editTop);
  // Leaving a nested view by tab is a fresh root, never a stale staff detail.
  await button(page,"レジ").click();
  await rootTop(page);
  await button(page,"設定").click();
  await rootTop(page);
});
