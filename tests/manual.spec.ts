import {test,expect} from "@playwright/test";
test("設定→目次→記事、検索履歴・ページ位置を保って戻る",async({page})=>{
 await page.goto("/");await page.getByRole("button",{name:"設定",exact:true}).click();await page.getByRole("link",{name:/操作マニュアル/}).click();
 await expect(page.getByRole("heading",{name:"操作マニュアル",exact:true})).toBeVisible();
 await page.getByRole("link",{name:/商品 登録・在庫/}).click();
 await expect(page.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
 await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
 const q=page.getByRole("searchbox",{name:"機能名・操作で検索"});await q.fill("CSV");
 // The category list initially contains this article too. Wait for the
 // deferred search results and let click scroll/retry on DOM replacement.
 await expect(page.getByRole("heading",{name:/検索結果/})).toBeVisible();
 await expect(page.locator("[data-back-retained-front] .search-focus-results")).not.toHaveAttribute("aria-busy","true");
 const link=page.getByRole("link",{name:/商品CSVを一括で取り込む/});await link.click();
 await expect(page.getByRole("heading",{name:"商品CSVを一括で取り込む"})).toBeVisible();await expect(page.getByRole("heading",{name:"操作手順"})).toBeVisible();
 const image=page.getByRole("img");await image.scrollIntoViewIfNeeded();await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await page.getByRole("link",{name:"戻る",exact:true}).click();await expect(q).toHaveValue("CSV");await expect(link).toBeVisible();
 await page.goBack();await expect(page.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
 await q.fill("ぜったいにない検索語");await expect(page.getByRole("status",{name:""}).filter({hasText:"該当する記事はありません"})).toBeVisible();
 await page.getByRole("button",{name:"検索をクリア"}).click();await expect(q).toHaveValue("");
 const done=page.getByRole("button",{name:"完了",exact:true});if(await done.isVisible())await done.click();
 await page.getByRole("link",{name:"戻る",exact:true}).click();await expect(page.getByRole("heading",{name:"サポート・情報",exact:true})).toBeVisible();
});
test("初回準備済みならオフライン・小画面でも記事と画像を開ける",async({page,context})=>{
 await page.goto("/");await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
 if (!await page.evaluate(()=>!!navigator.serviceWorker.controller)) await page.reload();
 await context.setOffline(true);await page.setViewportSize({width:320,height:667});await page.emulateMedia({colorScheme:"dark"});
 await page.getByRole("button",{name:"設定",exact:true}).click();await page.getByRole("link",{name:/操作マニュアル/}).click();
 await page.getByRole("link",{name:/初めてスマホレジ「ぽす」を使う方/}).click();await page.getByRole("link",{name:/はじめての会計：商品を1つ売る/}).click();
 await expect(page.getByRole("heading",{name:"はじめての会計：商品を1つ売る"})).toBeVisible();
 const img=page.getByRole("img");await img.scrollIntoViewIfNeeded();await expect.poll(()=>img.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
for (const standalone of [false,true]) test("記事から戻ると長い目次の閲覧位置を復元する"+(standalone?"（ホーム画面版）":"（ブラウザ）"),async({page})=>{
 if(standalone) await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
 await page.setViewportSize({width:375,height:600});
 await page.goto("/manual#category=settings"); const article=page.getByRole("link",{name:"更新確認・お問い合わせ先を開く",exact:true});
 await article.scrollIntoViewIfNeeded();
 const y=()=>page.evaluate(()=>document.documentElement.hasAttribute("data-ios-standalone")?(document.querySelector("body > main")?.scrollTop||0):window.scrollY);
 const before=await y(); expect(before).toBeGreaterThan(70);await article.click();
 await expect(page.getByRole("heading",{name:"更新確認・お問い合わせ先を開く",exact:true})).toBeVisible();
 await page.getByRole("link",{name:"戻る",exact:true}).click();await expect(article).toBeVisible();
 await expect.poll(async()=>Math.abs(await y()-before)).toBeLessThan(5);
});
