import {test,expect,type Page} from "@playwright/test";

test.use({timezoneId:"UTC",locale:"ja-JP"});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const currentTime="2026-12-28T15:15:00Z"; // 29日 00:15 JST
async function start(page:Page) {
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.clock.setFixedTime(new Date(currentTime));
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
}
async function enterDetails(page:Page){
  await button(page,"売上").click();
  await expect(page.getByRole("heading",{name:"本日の売上",exact:true})).toBeVisible({timeout:20000});
  // Let the sale tab's own entry/data render complete before tapping another
  // detail transition, as a user would after seeing the overview.
  await page.locator("main").evaluate(async node=>{
    await Promise.all(node.getAnimations().map(animation=>animation.finished.catch(()=>undefined)));
  });
  await page.waitForTimeout(250);
  await button(page,"売上の詳細を見る").click();
  await expect(page.getByRole("heading",{name:"売上集計",exact:true})).toBeVisible({timeout:20000});
}
const mode=(page:Page)=>page.getByLabel("集計方法");
async function top(page:Page){
  await page.evaluate(()=>{document.querySelector("body > main")?.scrollTo(0,0);window.scrollTo(0,0);});
}
const chart=(page:Page,name:string)=>page.getByRole("region",{name:name+"のグラフ"});

test("五つの集計グラフは一覧と同じJST純売上・返品・取消、期間移動と小画面・ダークを保持",async({page},testInfo)=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:375,height:667});
  await start(page);
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      const records=[
        {id:"today",date:"2026-12-28T15:00:00Z",price:600,quantity:1,name:"靴下",product:"P0000000000000001",method:"現金",tax:10},
        {id:"today2",date:"2026-12-28T15:01:00Z",price:250,quantity:1,name:"コーヒー",product:"P0000000000000002",method:"PayPay",tax:8},
        {id:"yesterday",date:"2026-12-28T14:59:59Z",price:200,quantity:2,name:"靴下",product:"P0000000000000001",method:"現金",tax:10},
        {id:"old",date:"2026-12-01T12:00:00Z",price:400,quantity:2,name:"お菓子",product:"P0000000000000003",method:"PayPay",tax:8},
        {id:"past",date:"2025-01-15T12:00:00Z",price:3700,quantity:1,name:"架空のとても長い商品名です".repeat(5),product:"P0000000000000004",method:"現金",tax:0},
        {id:"void",date:"2026-12-28T15:00:00Z",price:9999,quantity:1,name:"取消商品",product:"P0000000000000005",method:"現金",tax:10},
      ];
      for(const r of records){
        const createdAt=Date.parse(r.date),total=r.price*r.quantity;
        tx.objectStore("sales").add({id:r.id,createdAt,updatedAt:createdAt,total,paid:total,discount:0,method:r.method,void:r.id==="void",
          ...(r.id==="old"?{refunds:[{id:"refund",createdAt:Date.parse("2026-12-28T16:00:00Z"),returnDate:"2026-12-27",restock:false,lines:[{itemId:r.id+"-line",quantity:1,net:400}]},{id:"cancelled-refund",createdAt:Date.parse("2026-12-28T16:01:00Z"),cancelledAt:Date.parse("2026-12-28T16:02:00Z"),restock:false,lines:[{itemId:r.id+"-line",quantity:1,net:400}]}]}:{})});
        tx.objectStore("saleItems").add({id:r.id+"-line",saleId:r.id,productId:r.product,name:r.name,price:r.price,quantity:r.quantity,net:total,taxRate:r.tax,tracked:false,createdAt,updatedAt:createdAt});
      }
    };
  }));
  await enterDetails(page);
  const daily=chart(page,"日別");
  await expect(daily.locator(".summary-chart-column")).toHaveCount(7);
  await expect(daily.locator('[data-period="2026-12-29"][data-current]')).toHaveAttribute("data-value","850");
  await expect(daily.locator('[data-period="2026-12-28"]')).toHaveAttribute("data-value","400");
  await expect(daily.locator('[data-period="2026-12-27"] .summary-vertical-bar')).toHaveAttribute("data-negative","");
  await expect(daily.locator('[data-period="2026-12-26"]')).toHaveAttribute("data-value","0");
  await expect(daily.getByRole("img")).toHaveAttribute("aria-label",/2026-12-27、¥-400、-1点/);
  await expect(daily.getByRole("img")).toHaveAttribute("aria-label",/2026-12-29 今日、¥850、2点/);
  await expect(page.locator("section").filter({has:page.getByRole("heading",{name:"売上集計",exact:true})}).locator(".line").first()).toContainText("¥850");
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-daily-SE-light.png")});
  await page.setViewportSize({width:390,height:844});
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-manual-daily.png")});
  await page.setViewportSize({width:375,height:667});
  await button(page,"前の7日").click();
  await expect(daily.locator(".summary-chart-range")).toHaveText("2026-12-16 〜 2026-12-22");
  await daily.getByLabel("表示終了日").fill("2025-01-15");
  await expect(daily.locator('[data-period="2025-01-15"]')).toHaveAttribute("data-value","3700");
  await expect(daily.getByRole("button",{name:"前の7日"})).toBeDisabled();
  await daily.getByText("数値を見る",{exact:true}).click();
  await expect(daily.locator(".summary-chart-values")).toContainText("¥3,700");
  await expect(page.getByRole("heading",{name:"売上集計",exact:true})).toBeVisible();

  await mode(page).selectOption("月別");
  const monthly=chart(page,"月別");
  await expect(monthly.locator('[data-period="2026-12"][data-current]')).toHaveAttribute("data-value","1650");
  await expect(monthly.locator(".summary-chart-column")).toHaveCount(7);
  await monthly.getByLabel("表示終了月").fill("2025-01");
  await expect(monthly.locator('[data-period="2025-01"]')).toHaveAttribute("data-value","3700");

  await mode(page).selectOption("商品別");
  const product=chart(page,"商品別");
  await expect(product.locator(".summary-breakdown-row")).toHaveCount(4);
  await expect(product.getByRole("img")).toHaveAttribute("aria-label",/靴下、¥1,000、3点/);
  await expect(product.getByRole("img")).toHaveAttribute("aria-label",/コーヒー、¥250、1点/);
  await expect(product.getByRole("img")).toHaveAttribute("aria-label",/お菓子、¥400、1点/);
  await expect(product.getByRole("img")).not.toHaveAttribute("aria-label",/取消商品/);
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-product-SE-light.png")});
  await mode(page).selectOption("支払い別");
  await expect(chart(page,"支払い別").getByRole("img")).toHaveAttribute("aria-label",/現金、¥4,700、4点/);
  await expect(chart(page,"支払い別").getByRole("img")).toHaveAttribute("aria-label",/PayPay、¥650、2点/);
  await mode(page).selectOption("税率別");
  await expect(chart(page,"税率別").getByRole("img")).toHaveAttribute("aria-label",/税設定なし、¥3,700、1点/);
  await expect(chart(page,"税率別").getByRole("img")).toHaveAttribute("aria-label",/10%、¥1,000、3点/);
  await expect(chart(page,"税率別").getByRole("img")).toHaveAttribute("aria-label",/8%、¥650、2点/);
  for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[412,915],[430,932],[844,390],[768,1024],[1024,768],[1280,800],[1440,900]]){
    await page.setViewportSize({width,height});
    for(const name of ["日別","月別","商品別","支払い別","税率別"]){
      await mode(page).selectOption(name);
      await expect(chart(page,name)).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const region=chart(page,name);
      expect(await region.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
      if(name==="日別"||name==="月別"){
        const controls=region.locator(".summary-chart-period-controls");
        await expect.poll(()=>controls.evaluate(el=>{
          const input=el.querySelector("input"),buttons=el.querySelectorAll("button");
          if(!input||buttons.length!==2)return false;
          const date=input.getBoundingClientRect(),left=buttons[0].getBoundingClientRect(),right=buttons[1].getBoundingClientRect();
          return date.left>=left.right+1&&date.right<=right.left-1&&left.width>=43&&right.width>=43;
        })).toBe(true);
      }
    }
  }
  await mode(page).selectOption("日別");
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-PC-light.png")});
  await page.setViewportSize({width:375,height:667});
  await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-daily-SE-dark.png")});
  await mode(page).selectOption("商品別");
  await top(page);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("summary-product-SE-dark.png")});
  await expect(page.getByRole("heading",{name:"帳票出力"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"売上履歴",exact:true})).toBeVisible();
  await button(page,"戻る").click();
  await expect(page.getByRole("heading",{name:"本日の売上"})).toBeVisible();
});

test("10,000商品別集計のグラフは5件だけ描画し、旧一覧ページと独立して全範囲へ移動する",async({page})=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:375,height:667});
  await start(page);
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      const createdAt=Date.parse("2026-12-28T15:10:00Z"),total=10000*10001/2;
      tx.objectStore("sales").add({id:"large",createdAt,updatedAt:createdAt,total,paid:total,discount:0,method:"現金",void:false});
      for(let i=1;i<=10000;i++)tx.objectStore("saleItems").add({id:"item"+String(i).padStart(5,"0"),saleId:"large",productId:"P"+String(i).padStart(16,"0"),name:"架空商品"+i,price:i,quantity:1,net:i,taxRate:0,tracked:false,createdAt,updatedAt:createdAt});
    };
  }));
  await enterDetails(page);
  await mode(page).selectOption("商品別");
  const graph=chart(page,"商品別"),summary=page.locator("section").filter({has:page.getByRole("heading",{name:"売上集計",exact:true})});
  await expect(graph.locator(".summary-breakdown-row")).toHaveCount(5);
  await expect(graph.locator(".summary-chart-range")).toHaveText("1〜5 / 10,000 件");
  await expect(graph.locator(".summary-breakdown-row").first()).toContainText("¥10,000");
  await expect(summary.locator(".line")).toHaveCount(20);
  const firstList=await summary.locator(".line").first().textContent();
  await graph.getByRole("button",{name:"グラフを次の5件へ"}).click();
  await expect(graph.locator(".summary-chart-range")).toHaveText("6〜10 / 10,000 件");
  await expect(graph.locator(".summary-breakdown-row").first()).toContainText("¥9,995");
  await expect.poll(()=>summary.locator(".line").first().textContent()).toBe(firstList);
  await summary.getByRole("group",{name:"売上集計のページ切り替え"}).getByRole("button",{name:"次へ"}).click();
  await expect.poll(()=>summary.locator(".line").first().textContent()).not.toBe(firstList);
  await expect(graph.locator(".summary-chart-range")).toHaveText("6〜10 / 10,000 件");
  await mode(page).selectOption("税率別");
  await expect(chart(page,"税率別").getByRole("img")).toHaveAttribute("aria-label",/¥50,005,000、10000点/);
});

test("空の店舗でも全方法のグラフと明細・帳票を維持し、共有レジのみへ権限拡大しない",async({page})=>{
  test.setTimeout(90000);
  await start(page);
  await enterDetails(page);
  for(const name of ["日別","月別","商品別","支払い別","税率別"]){
    await mode(page).selectOption(name);
    await expect(chart(page,name)).toContainText("集計対象の売上はありません");
    await expect(chart(page,name).getByRole("img")).toHaveCount(0);
  }
  await expect(page.getByRole("heading",{name:"帳票出力"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"売上履歴",exact:true})).toBeVisible();
  const shared={id:crypto.randomUUID(),name:"架空レジ店舗",role:"cashier"};
  const grant={actor:"cashier",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}};
  await page.context().route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"}});
    const {action,store}=route.request().postDataJSON();expect(store).toBe(shared.id);
    const json=action==="account"?{owner:false,stores:[shared],members:[],invitations:[],offlineCheckout:true,deltaSync:true}:action==="read"?{role:"cashier",version:1,cursor:"v1",serverTime:Date.now(),data:{products:[],sales:[],saleItems:[]},offlineGrant:grant}:undefined;
    if(!json)throw Error("Unexpected mock API action");
    await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
  });
  await page.evaluate(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},shared.id);
  await page.reload();
  await expect(page.locator(".shop-select")).toContainText("レジのみ",{timeout:20000});
  await expect(button(page,"売上")).toBeDisabled();
  await expect(page.locator(".summary-chart")).toHaveCount(0);
});
