import {test,expect} from "@playwright/test";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
test.beforeEach(async({page})=>{
 await page.route("**/*",async route=>{
  const u=new URL(route.request().url());
  if(u.hostname==="localhost"||u.hostname==="127.0.0.1")return route.continue();
  if(u.pathname==="/api/pos/help")return route.fulfill({headers:{"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"},json:{limit:10,remaining:10}});
  return route.abort();
 });
});
test("SE幅：必須マークが在庫管理の有効状態に追従",async({page})=>{
 await page.goto("/");
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await page.getByRole("button",{name:"商品を登録",exact:true}).click();
 await expect(page.locator(".required-legend").first()).toBeVisible();
 await expect(page.getByLabel("商品名",{exact:true})).toHaveAttribute("required","");
 await expect(page.getByLabel("価格（円）",{exact:true})).toHaveAttribute("required","");
 await expect(page.getByLabel("在庫数",{exact:true})).toHaveAttribute("required","");
 const stock=page.locator('label').filter({has:page.locator('input[name=stock]')});
 await expect(stock.locator(".required-mark")).toBeVisible();
 await page.getByText("在庫を管理しない",{exact:true}).click();
 await expect(stock.locator(".required-mark")).toHaveCount(0);
 await expect(stock.locator("input")).toBeDisabled();
 await expect(stock.locator("input")).not.toHaveAttribute("required","");
 await page.getByText("在庫を管理しない",{exact:true}).click();
 await expect(stock.locator(".required-mark")).toBeVisible();
 await expect(stock.locator("input")).toHaveAttribute("required","");
});
test("SE幅：起動時の明示ライト、画面復帰、OSテーマ切替",async({page})=>{
 await page.emulateMedia({colorScheme:"dark"});
 await page.addInitScript(()=>localStorage.setItem("pos.theme","light"));
 await page.goto("/");
 const root=page.locator("html");
 await expect(root).toHaveAttribute("data-theme","light");
 await expect(root).toHaveCSS("background-color","rgb(250, 248, 243)");
 await expect.poll(()=>page.locator('meta[name="theme-color"]').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.getAttribute("content")))] )).toEqual(["#faf8f3"]);
 await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
 await expect(root).toHaveAttribute("data-theme","dark");
 await expect.poll(()=>page.locator('meta[name="theme-color"]').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.getAttribute("content")))] )).toEqual(["#211c18"]);
 await page.evaluate(()=>{localStorage.setItem("pos.theme","system");document.dispatchEvent(new Event("visibilitychange"));});
 await page.emulateMedia({colorScheme:"light"});
 await expect(root).toHaveAttribute("data-theme","light");
});
test("SE幅：クラウドAIとオフラインAIを色・アイコン・範囲で区別",async({page})=>{
 await page.goto("/");
 await page.getByRole("button",{name:"AIチャット",exact:true}).click();
 const picker=page.getByLabel("AIの種類");
 await expect(picker).toHaveValue("luna");
 await expect(page.locator(".chat-model-picker .lucide-cloud")).toBeVisible();
 await expect(page.locator(".chat-mode-scope")).toContainText("使い方・売上・在庫");
 const cloud=await picker.evaluate(e=>getComputedStyle(e).color);
 await picker.selectOption("local");
 await expect(picker).toHaveValue("local");
 await expect(page.locator(".chat-model-picker .lucide-smartphone")).toBeVisible();
 await expect(page.locator(".thread-context")).toContainText("操作案内のみ");
 await expect(page.locator(".chat-mode-scope")).toContainText("通信不要");
 expect(await picker.evaluate(e=>getComputedStyle(e).color)).not.toBe(cloud);
});

test("LPの価格カード直後に匿名の7行比較表：SEからPCまで横にはみ出さず比較対象名を匿名化",async({page})=>{
 await page.goto("/lp");
 const table=page.getByRole("table",{name:"無料プランのスマホレジ機能比較"});
 await expect(table).toBeVisible();
 await expect(table.locator("tbody tr")).toHaveCount(7);
 const supported=[[1,0,0,0,0],[1,0,0,0,0],[1,0,0,0,0],[1,0,1,1,0],[1,1,1,1,1],[1,1,1,1,1],[1,0,0,1,0]];
 expect(await table.locator("tbody tr").evaluateAll(rows=>rows.map(r=>Array.from(r.querySelectorAll("td")).map(td=>Number(td.dataset.supported==="true"))))).toEqual(supported);
 for(const width of [320,375,390,1280]){
  await page.setViewportSize({width,height:800});
  expect(await table.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth+1})).toBe(true);
 }
 const comparison=page.locator(".lp-free-comparison");
 expect(await comparison.evaluate(e=>Boolean(e.previousElementSibling?.classList.contains("lp-start-cost-note-before-table")&&e.nextElementSibling?.classList.contains("lp-fee-card")&&e.nextElementSibling?.nextElementSibling?.classList.contains("lp-start-cost-growth-title")))).toBe(true);
 await expect(table.locator("thead th")).toHaveText(["無料機能","ぽす","A社","B社","C社","D社"]);
 await expect(comparison.locator("a[href]")).toHaveCount(0);
 await comparison.locator("summary").click();
 await expect(comparison.locator("a[href]")).toHaveCount(0);
 await expect(comparison.locator(".lp-comparison-notes p")).toHaveCount(3);
 await expect(comparison.getByText("調査根拠")).toHaveCount(0);
 await expect(comparison).toContainText("2026年12月29日");
});

test("B配色：全5タブの温かい背景、選択と主要操作の緑、小面積アクセントを明暗・SE/Android/PCで維持",async({page},info)=>{
 test.setTimeout(150000);
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await page.goto("/");
 const root=page.locator("html");
 const token=(name:string)=>page.evaluate(key=>getComputedStyle(document.documentElement).getPropertyValue(key).trim(),name);
 const tab=(name:string)=>page.getByRole("button",{name,exact:true});
 for(const palette of [
  {mode:"light",bg:"#faf8f3",ink:"#4b2e1e",primary:"#2e5a45",mustard:"#e2b957",yellow:"#f4e7cc",selected:"#f0e7d8",scan:"#f3eddf",paper:"#fff",nav:"rgb(75, 46, 30)",selectedInk:"rgb(46, 90, 69)",primaryRgb:"rgb(46, 90, 69)",selectedRgb:"rgb(240, 231, 216)",scanRgb:"rgb(243, 237, 223)"},
  {mode:"dark",bg:"#211c18",ink:"#f8f1e6",primary:"#a7d4b1",mustard:"#d9b56b",yellow:"#453623",selected:"#46382d",scan:"#393026",paper:"#2e251e",nav:"rgb(248, 241, 230)",selectedInk:"rgb(181, 220, 181)",primaryRgb:"rgb(167, 212, 177)",selectedRgb:"rgb(70, 56, 45)",scanRgb:"rgb(57, 48, 38)"},
 ]){
  await page.evaluate(theme=>{localStorage.setItem("pos.theme",theme);window.dispatchEvent(new Event("pageshow"))},palette.mode);
  await expect(root).toHaveAttribute("data-theme",palette.mode);
  for(const [name,value] of Object.entries({"--bg":palette.bg,"--ink":palette.ink,"--paper":palette.paper,"--primary":palette.primary,"--accent-gold":palette.mustard,"--accent-yellow":palette.yellow,"--brand-muted":palette.selected,"--scan-paper":palette.scan})){
   expect(await token(name)).toBe(value);
  }
  await expect(page.locator('.tab-marker')).toHaveCSS("background-color",palette.selectedRgb);
  for(const [width,height] of [[320,667],[375,667],[390,844],[1280,800]]){
   await page.setViewportSize({width,height});
   for(const name of ["商品","バーコード","売上","設定","レジ"]){
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute("aria-current","true");
    await expect(tab(name)).toHaveCSS("color",palette.selectedInk);
    await expect(page.locator('nav button[aria-current="false"]').first()).toHaveCSS("color",palette.nav);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(name==="商品")await expect(tab("商品を登録")).toHaveCSS("background-color",palette.primaryRgb);
    if(name==="レジ")await expect(page.locator(".register-actions .scanner:not(.active)")).toHaveCSS("background-color",palette.scanRgb);
    if(name==="売上")await expect(page.locator(".sales-overview .total")).toHaveCSS("color",palette.nav);
    if(width===375||width===1280&&name==="レジ")await page.screenshot({animations:"disabled",path:info.outputPath(palette.mode+"-"+width+"-"+name+".png")});
   }
  }
 }
});

test("B配色：商品フォームと破棄確認の主/副/危険・必須表示を明暗で維持",async({page},info)=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await page.emulateMedia({reducedMotion:"reduce",colorScheme:"light"});
 await page.goto("/");
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await page.getByRole("button",{name:"商品を登録",exact:true}).click();
 const name=page.getByLabel("商品名",{exact:true}),price=page.getByLabel("価格（円）",{exact:true});
 await name.fill("架空の雑貨");await price.fill("450");
 await expect(page.locator(".required-mark").first()).toHaveCSS("color","rgb(169, 64, 49)");
 await expect(name).toHaveCSS("background-color","rgb(250, 248, 243)");
 await page.getByRole("button",{name:"戻る",exact:true}).click();
 const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
 await expect(confirm).toBeVisible();await expect(confirm).toHaveCSS("background-color","rgb(255, 255, 255)");
 await expect(confirm.getByRole("button",{name:"編集を続ける"})).toHaveCSS("background-color","rgb(46, 90, 69)");
 await expect(confirm.getByRole("button",{name:"破棄して戻る"})).toHaveCSS("color","rgb(169, 64, 49)");
 await page.screenshot({animations:"disabled",path:info.outputPath("light-form-confirm.png")});
 await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
 await expect(confirm).toHaveCSS("background-color","rgb(46, 37, 30)");
 await expect(confirm.getByRole("button",{name:"編集を続ける"})).toHaveCSS("background-color","rgb(181, 220, 181)");
 await expect(confirm.getByRole("button",{name:"破棄して戻る"})).toHaveCSS("color","rgb(255, 177, 158)");
 await page.screenshot({animations:"disabled",path:info.outputPath("dark-form-confirm.png")});
 await confirm.getByRole("button",{name:"編集を続ける"}).click();await expect(name).toHaveValue("架空の雑貨");
 await expect(name).toHaveCSS("background-color","rgb(33, 28, 24)");
 await expect(page.locator(".required-mark").first()).toHaveCSS("color","rgb(255, 177, 158)");
});

test("B配色：今日が返品による負の売上でも茶色に上書きせず赤・負値を保持",async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await page.emulateMedia({reducedMotion:"reduce",colorScheme:"light"});
 await page.clock.setFixedTime(new Date("2026-12-29T15:30:00Z"));
 await page.goto("/");
 await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeEnabled();
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
   const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite"),createdAt=Date.parse("2026-12-28T11:00:00Z");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
     tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
     tx.objectStore("sales").add({id:"sample",createdAt,updatedAt:createdAt,total:1200,paid:1200,discount:0,method:"現金",void:false,refunds:[{id:"sample-return",createdAt:Date.parse("2026-12-29T15:10:00Z"),returnDate:"2026-12-30",restock:false,lines:[{itemId:"sample-item",quantity:1,net:1200}]}]});
     tx.objectStore("saleItems").add({id:"sample-item",saleId:"sample",productId:"P0000000000000001",name:"合成品",price:1200,quantity:1,net:1200,taxRate:0,tracked:false,createdAt,updatedAt:createdAt});
   };
 }));
 await page.getByRole("button",{name:"売上",exact:true}).click();
 await expect(page.locator(".sales-overview .total")).toHaveText("¥-1,200");
 const today=page.locator(".sales-chart-column[data-today] .sales-bar[data-negative]");
 await expect(today).toHaveCSS("background-color","rgb(169, 64, 49)");
 await page.getByRole("button",{name:"売上の詳細を見る",exact:true}).click();
 const detail=page.locator(".summary-chart-column[data-current] .summary-vertical-bar[data-negative]");
 await expect(detail).toHaveCSS("background-color","rgb(169, 64, 49)");
 await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
 await expect(detail).toHaveCSS("background-color","rgb(255, 177, 158)");
 await page.getByRole("button",{name:"戻る",exact:true}).click();
 await expect(today).toHaveCSS("background-color","rgb(255, 177, 158)");
});
