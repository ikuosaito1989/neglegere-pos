import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.use({timezoneId:"UTC",serviceWorkers:"block"});
test("synthetic browser warm gross profit",async({page})=>{
 test.skip(process.env.POS_GROSS_BROWSER_BENCH!=="1","Optional synthetic browser performance benchmark");
 test.setTimeout(240000);
 const n=Number(process.env.POS_GROSS_N||10000);
 await skipOptionalCashOpening(page);
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await page.clock.setFixedTime(new Date("2026-12-30T15:15:00Z"));
 await page.goto("/");
 await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeEnabled({timeout:20000});
 const seedStart=Date.now();
 await page.evaluate(n=>new Promise<void>((resolve,reject)=>{
   const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
     tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
     const totals=tx.objectStore("reportTotals"),ledger=tx.objectStore("reportLedger"),sales=tx.objectStore("sales"),items=tx.objectStore("saleItems");
     totals.clear();ledger.clear();sales.clear();items.clear();
     totals.put({id:"global",revision:crypto.randomUUID(),ready:true,saleCount:n,tax:{0:n*100,1:0,8:0,10:0},cash:{sales:n*100,returns:0,returnCancellations:0}});
     const createdAt=Date.parse("2026-12-30T15:00:00Z");
     for(let i=0;i<n;i++){
       const id="gross"+String(i).padStart(8,"0"),pid="P"+String(i%1000).padStart(8,"0"),name="商品 "+pid;
       sales.put({id,createdAt,updatedAt:createdAt,total:100,paid:100,discount:0,method:"現金",void:false});
       items.put({id:id+"-line",saleId:id,productId:pid,name,price:100,cost:i%2?null:20,quantity:1,net:100,taxRate:0,tracked:false,createdAt,updatedAt:createdAt});
       ledger.put({id,days:["2026-12-31"],aliases:[JSON.stringify([name.replace(/\s/g,""),pid])],tax:{0:100,1:0,8:0,10:0},cash:{sales:100,returns:0,returnCancellations:0}});
     }
   };
 }),n);
 console.log(JSON.stringify({n,seedMs:Date.now()-seedStart}));
 await page.getByRole("button",{name:"売上",exact:true}).click();
 await page.getByRole("button",{name:"売上の詳細を見る",exact:true}).click();
 const start=Date.now();
 await page.getByRole("button",{name:"粗利",exact:true}).click();
 const gross=page.locator(".gross-profit");
 await expect(gross.locator(".total")).toHaveText("¥"+(n*40).toLocaleString("ja-JP"),{timeout:60000});
 console.log(JSON.stringify({n,displayMs:Date.now()-start}));
 await expect(gross).toContainText("80％");
 await expect(gross).toContainText("原価不明の販売・返品・取消明細 "+(n/2).toLocaleString("ja-JP")+"件");
 await expect(gross.locator(".gross-profit-product")).toHaveCount(20);
 await expect(gross).toContainText("1 / 50 ページ");
 console.log(JSON.stringify({n,displayMs:Date.now()-start,groups:1000}));
});
