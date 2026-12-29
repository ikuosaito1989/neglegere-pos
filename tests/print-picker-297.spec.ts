import { test, expect } from "@playwright/test";

test("1万商品の印刷選択、登録日/番号/カテゴリ/バーコード検索、全ページ一括処理と固定フッター", async ({page}, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({width:375,height:667});
  const origin=new URL(testInfo.project.use.baseURL??"http://localhost:3000").origin;
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00+09:00"));
  await page.goto("/");
  const b=(label:string)=>page.getByRole("button",{name:label,exact:true});
  await b("商品").click();
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos");
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result, tx=db.transaction("products","readwrite"), table=tx.objectStore("products");
      tx.oncomplete=()=>{db.close();resolve()};
      tx.onabort=()=>reject(tx.error);
      const today=Date.parse("2026-12-29T08:00:00+09:00"),week=Date.parse("2026-12-23T00:00:00+09:00");
      const old=Date.parse("2026-12-22T23:59:59+09:00");
      for(let i=1;i<=10000;i++){
        const createdAt=i<=25?today:i<=35?week:old;
        table.add({id:"P"+String(i).padStart(16,"0"),productNumber:i,name:i===1?"手作りポーチ":i===2?"オリジナル巾着":i===3?"ミニトート":i===4?"カフェラテ":i===5?"カフェラテ 大":i===6?"カフェラッテ":i===7?"カフェラテ 小":"検証商品"+i,
          scanCode:i===3?"4901234567894":undefined,price:[180,650,900][(i-1)%3],taxRate:10,stock:10,category:i<=25?"手作り":"雑貨",createdAt,updatedAt:createdAt+i});
      }
    };
  }));
  await page.reload();await b("バーコード").click();
  await b("印刷する商品を選ぶ").click();
  const dialog=page.getByRole("dialog",{name:"印刷する商品"});
  const search=dialog.getByRole("searchbox",{name:"商品検索"});
  const footer=dialog.locator(".print-picker-footer");
  await expect(dialog.getByText("全10,000商品")).toBeVisible();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(20);
  await dialog.getByRole("button",{name:"今日登録",exact:true}).click();
  await expect(dialog.getByText("絞り込み結果 25件",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"表示対象をすべて選択（25件）",exact:true}).click();
  await expect(footer).toContainText("25商品を選択中・25枚");
  await dialog.getByRole("button",{name:"次へ",exact:true}).click();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(5);
  await expect(dialog.getByLabel("手作りポーチの枚数")).toHaveValue("1");
  await dialog.getByRole("button",{name:"直近7日",exact:true}).click();
  await expect(dialog.getByText("絞り込み結果 35件",{exact:true})).toBeVisible();
  await dialog.getByLabel("カテゴリーで絞り込む").selectOption("category:雑貨");
  await expect(dialog.getByText("絞り込み結果 10件",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"表示対象をすべて選択（10件）",exact:true}).click();
  await expect(footer).toContainText("35商品を選択中・35枚");
  await dialog.getByRole("button",{name:"表示対象をすべて解除（10件）",exact:true}).click();
  await expect(footer).toContainText("25商品を選択中・25枚");
  await dialog.getByLabel("カテゴリーで絞り込む").selectOption("all");
  await search.fill("No.001");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(1);
  await dialog.getByRole("button",{name:"手作りポーチを1枚増やす"}).click();
  await expect(dialog.getByLabel("手作りポーチの枚数")).toHaveValue("2");
  await search.fill("4901234567894");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(1);
  await expect(dialog.getByLabel("ミニトートの枚数")).toHaveValue("1");
  await page.context().setOffline(true);
  // Same scoped search works offline on kana/width variants, and a typo is a
  // candidate only; no quantity is changed by input or by sorting.
  await search.fill("みにとーと");
  await expect(dialog.getByLabel("ミニトートの枚数")).toHaveValue("1");
  await search.fill("ｶﾌｪﾗﾃ");
  const names=dialog.locator(".print-picker-product-info b");
  await expect(names.first()).toHaveText("カフェラテ");
  await expect(dialog.getByLabel("カフェラッテの枚数")).toBeVisible();
  await dialog.getByRole("button",{name:"完了",exact:true}).click();
  await dialog.getByLabel("印刷商品の並び順").selectOption("price-desc");
  await expect(names.first()).toHaveText("カフェラテ");
  // Every literal match precedes a typo even with explicit sorting.
  const ranked=await names.allTextContents();
  expect(ranked.indexOf("カフェラッテ")).toBeGreaterThan(ranked.indexOf("カフェラテ 小"));
  await expect(footer).toContainText("25商品を選択中・26枚");
  await dialog.getByLabel("印刷商品の並び順").selectOption("relevance");
  // Do not commit text or permit bulk selection while Japanese IME composes.
  await search.dispatchEvent("compositionstart",{data:""});
  await search.fill(""); // IME can briefly produce an empty intermediate value
  await search.fill("み");
  await expect(dialog.locator(".print-picker-results")).toHaveAttribute("inert","");
  await expect.poll(()=>dialog.locator(".print-picker-product-info b").first().textContent()).toContain("トート");
  await expect(dialog.getByRole("button",{name:/表示対象をすべて解除/})).toBeDisabled();
  await search.fill("みにとーと");
  await search.dispatchEvent("compositionend",{data:"みにとーと"});
  await expect(dialog.locator(".print-picker-results")).not.toHaveAttribute("inert","");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(1);
  await expect(dialog.getByLabel("ミニトートの枚数")).toHaveValue("1");
  await search.fill("4901234567895"); // one digit wrong: no inferred JAN
  await expect(dialog.getByText("該当する商品はありません。")).toBeVisible();
  await search.fill("手作り"); // category remains searchable
  await dialog.getByRole("button",{name:"完了",exact:true}).click();
  await expect(dialog.getByText("絞り込み結果 25件",{exact:true})).toBeVisible();
  await page.context().setOffline(false);
  await search.fill("");
  await dialog.getByRole("button",{name:"完了",exact:true}).click();
  await dialog.getByRole("button",{name:"選択済み（25）",exact:true}).click();
  await expect(dialog.getByText("絞り込み結果 25件",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"一括枚数",exact:true}).click();
  const bulk=page.getByRole("dialog",{name:"一括枚数"});
  await bulk.getByLabel("枚数",{exact:true}).fill("501");
  await expect(bulk.getByRole("button",{name:"反映",exact:true})).toBeDisabled();
  await bulk.getByLabel("枚数",{exact:true}).fill("3");
  await bulk.getByRole("button",{name:"反映",exact:true}).click();
  await expect(footer).toContainText("25商品を選択中・75枚");

  // Select all 10k via one action, not by iterating the rendered page;
  // previously selected per-product quantities remain intact.
  await dialog.getByRole("group",{name:"選択済み商品の絞り込み"}).getByRole("button",{name:"すべて",exact:true}).click();
  await dialog.getByRole("group",{name:"登録日で絞り込む"}).getByRole("button",{name:"すべて",exact:true}).click();
  await dialog.getByRole("button",{name:"表示対象をすべて選択（10,000件）",exact:true}).click();
  await expect(footer).toContainText("10000商品を選択中・10050枚");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(20);
  await dialog.getByRole("button",{name:"表示対象をすべて解除（10,000件）",exact:true}).click();
  await expect(footer).toContainText("0商品を選択中・0枚");

  await dialog.getByRole("button",{name:"今日登録",exact:true}).click();
  await dialog.getByLabel("印刷商品の並び順").selectOption("created-old");
  for(const name of ["手作りポーチ","オリジナル巾着","ミニトート"]){
    await search.fill(name);
    await expect(dialog.locator(".print-picker-results")).not.toHaveAttribute("inert","");
    await dialog.getByRole("checkbox",{name:new RegExp(name+" ¥")}).check();
  }
  await search.fill("");
  await dialog.getByRole("button",{name:"完了",exact:true}).click();
  await dialog.getByRole("button",{name:"選択済み（3）",exact:true}).click();
  await dialog.getByLabel("手作りポーチの枚数").fill("2");
  await dialog.getByLabel("ミニトートの枚数").fill("2");
  await expect(footer).toContainText("3商品を選択中・5枚");
  for(const width of [320,375,1280]){
    await page.setViewportSize({width,height:667});
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    if(width===375) expect(await dialog.locator(".print-picker-compact").evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
    const decision=await dialog.getByRole("button",{name:"決定"}).boundingBox();
    expect(decision!.height).toBeGreaterThanOrEqual(44);
    expect(decision!.y+decision!.height).toBeLessThanOrEqual(667);
  }
  await page.setViewportSize({width:375,height:667});
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.screenshot({path:testInfo.outputPath("picker-se-light.png"),animations:"disabled"});
  await page.emulateMedia({colorScheme:"dark"});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.screenshot({path:testInfo.outputPath("picker-se-dark.png"),animations:"disabled"});
  await page.emulateMedia({colorScheme:"light"});
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await dialog.getByRole("button",{name:"決定",exact:true}).click();
  await expect(page.locator("main fieldset").getByText("3商品を選択中・5枚",{exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("picker-main-se.png"),animations:"disabled",fullPage:true});
  await page.getByLabel("種類").selectOption("商品一覧");
  await b("印刷する商品を選ぶ").click();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"一括枚数"})).toHaveCount(0);
  await expect(footer).toContainText("3商品を選択中");
  await dialog.getByRole("button",{name:"決定",exact:true}).click();
  await expect(page.locator("main fieldset").getByText("3商品を選択中",{exact:true})).toBeVisible();
});
