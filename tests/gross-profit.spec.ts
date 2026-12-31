import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.use({timezoneId:"UTC",serviceWorkers:"block"});
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));});
test("期間粗利：会計時の原価・返品・不明明細を集計、売上集計や帳票も維持",async({page},testInfo)=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:375,height:812});
  await page.clock.setFixedTime(new Date("2026-12-30T15:15:00Z"));
  await page.goto("/");
  await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeEnabled({timeout:20000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos"); req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
      tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
      for(const [id,name,net,price,cost,quantity,date] of [
        ["coffee","ドリップコーヒー",850,450,150,2,"2026-12-30T15:00:00Z"],
        ["jam","いちごジャム",550,550,220,1,"2026-12-30T15:00:00Z"],
        ["unknown","焼き菓子",300,300,null,1,"2026-12-30T15:00:00Z"],
        ["old","ドリップコーヒー",250,250,100,1,"2026-11-30T12:00:00Z"],
      ] as const){
        const createdAt=Date.parse(date);
        tx.objectStore("sales").add({id,createdAt,updatedAt:createdAt,total:net,paid:net,discount:price*quantity-net,method:"現金",void:false,
          ...(id==="old"?{refunds:[{id:"r",createdAt:Date.parse("2026-12-29T00:00:00Z"),returnDate:"2026-12-29",restock:false,lines:[{itemId:id+"-line",quantity:1,net}]}]}:{})});
        tx.objectStore("saleItems").add({id:id+"-line",saleId:id,productId:id==="old"||id==="coffee"?"P0000000000000001":"P"+id,name,price,cost,quantity,net,taxRate:0,tracked:false,createdAt,updatedAt:createdAt});
      }
    };
  }));
  await page.getByRole("button",{name:"売上",exact:true}).click();
  await page.getByRole("button",{name:"売上の詳細を見る",exact:true}).click();
  await page.getByRole("button",{name:"粗利",exact:true}).click();
  const gross=page.locator(".gross-profit");
  await expect(gross.locator(".total")).toHaveText("¥730");
  await expect(gross).toContainText("63.5％");
  await expect(gross).toContainText("原価不明の販売・返品・取消明細 1件");
  await expect(gross).toContainText("¥1,450");
  await expect(gross).toContainText("¥1,150");
  await expect(gross).toContainText("¥420");
  await expect(gross.locator(".gross-profit-product").first()).toContainText("ドリップコーヒー");
  await expect(gross.locator(".gross-profit-product").last()).toContainText("—");
  for(const width of [320,375,390,1366]){
    await page.setViewportSize({width,height:812});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({width:375,height:812});
  await page.getByRole("heading",{name:"売上集計",exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath("gross-profit-light-375.png")});
  await gross.locator(".gross-profit-total").evaluate(el=>{
    const delta=el.getBoundingClientRect().top-86,main=document.querySelector<HTMLElement>("body > main");
    if(document.documentElement.hasAttribute("data-ios-standalone")&&main)main.scrollBy({top:delta,behavior:"instant"});
    else window.scrollBy({top:delta,behavior:"instant"});
  });
  await page.screenshot({path:testInfo.outputPath("gross-profit-detail-375.png")});
  await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await expect(gross.locator(".total")).toHaveText("¥730");
  await gross.getByLabel("粗利集計期間").selectOption("日次");
  await gross.getByRole("button",{name:"集計する"}).click();
  await expect(gross.locator(".total")).toHaveText("¥880");
  await expect(gross).toContainText("62.9％");
  await page.getByRole("group",{name:"売上集計の表示"}).getByRole("button",{name:"売上",exact:true}).click();
  await expect(page.getByLabel("集計方法")).toBeVisible();
  await expect(page.getByRole("heading",{name:"帳票出力"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"売上履歴",exact:true})).toBeVisible();
});
