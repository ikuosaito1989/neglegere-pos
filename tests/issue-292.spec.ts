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
});
test("SE幅：起動時の明示ライト、画面復帰、OSテーマ切替",async({page})=>{
 await page.emulateMedia({colorScheme:"dark"});
 await page.addInitScript(()=>localStorage.setItem("pos.theme","light"));
 await page.goto("/");
 const root=page.locator("html");
 await expect(root).toHaveAttribute("data-theme","light");
 await expect(root).toHaveCSS("background-color","rgb(250, 248, 243)");
 await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content","#faf8f3");
 await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
 await expect(root).toHaveAttribute("data-theme","dark");
 await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content","#1d211c");
 await page.evaluate(()=>{localStorage.setItem("pos.theme","system");document.dispatchEvent(new Event("visibilitychange"));});
 await page.emulateMedia({colorScheme:"light"});
 await expect(root).toHaveAttribute("data-theme","light");
});
test("SE幅：クラウドAIとオフラインAIを色・アイコン・範囲で区別",async({page})=>{
 await page.goto("/");
 await page.getByRole("button",{name:"AIチャット",exact:true}).click();
 const picker=page.getByLabel("チャットのモデル");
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
 expect(await comparison.evaluate(e=>Boolean(e.previousElementSibling?.classList.contains("lp-start-cost-note-before-table")&&e.nextElementSibling?.classList.contains("lp-start-cost-growth-title")))).toBe(true);
 await expect(table.locator("thead th")).toHaveText(["無料機能","ぽす","A社","B社","C社","D社"]);
 await expect(comparison.locator("a[href]")).toHaveCount(0);
 await comparison.locator("summary").click();
 await expect(comparison.locator("a[href]")).toHaveCount(0);
 await expect(comparison.locator(".lp-comparison-notes p")).toHaveCount(3);
 await expect(comparison.getByText("調査根拠")).toHaveCount(0);
 await expect(comparison).toContainText("2026年12月29日");
});

test("全タブは緑基調、スキャンのみ黄色のアクセントを持つ：SEとPC・ライト/ダーク",async({page})=>{
 await page.goto("/");
 const root=page.locator("html");
 const token=(name:string)=>page.evaluate(key=>getComputedStyle(document.documentElement).getPropertyValue(key).trim(),name);
 const tab=(name:string)=>page.getByRole("button",{name,exact:true});
 for(const [mode,primary,yellow] of [["light","#285942","#f8e7a8"],["dark","#a7d4b1","#514328"]] as const){
  await page.evaluate(theme=>{localStorage.setItem("pos.theme",theme);window.dispatchEvent(new Event("pageshow"))},mode);
  await expect(root).toHaveAttribute("data-theme",mode);
  expect(await token("--primary")).toBe(primary);
  expect(await token("--accent-yellow")).toBe(yellow);
  for(const width of [375,1280]){
   await page.setViewportSize({width,height:667});
   for(const name of ["商品","バーコード","売上","設定","レジ"]){
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute("aria-current","true");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(name==="商品")await expect(tab("商品を登録")).toHaveCSS("background-color",mode==="light"?"rgb(40, 89, 66)":"rgb(167, 212, 177)");
    if(name==="レジ")await expect(page.locator(".register-actions .scanner:not(.active)")).toHaveCSS("background-color",mode==="light"?"rgb(248, 231, 168)":"rgb(81, 67, 40)");
   }
  }
 }
});
