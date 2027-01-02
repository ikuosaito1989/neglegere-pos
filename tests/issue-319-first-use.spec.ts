import {test,expect} from "@playwright/test";
test("初回空状態・カテゴリー候補・店舗名・レジの任意案内",async({page},info)=>{
  await page.setViewportSize({width:375,height:667});await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(b("商品一覧から追加")).toBeEnabled();
  await b("商品").click();
  await expect(page.getByRole("heading",{name:"まずは商品を登録しましょう"})).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"商品検索"})).toHaveCount(0);
  await page.screenshot({path:info.outputPath("products-empty.png")});
  await b("バーコード").click();
  await expect(page.getByRole("heading",{name:"値札・QRコードを作りましょう"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"印刷設定"})).toHaveCount(0);
  await page.screenshot({path:info.outputPath("print-empty.png")});
  await b("商品").click();await b("商品を登録").click();
  await expect(page.getByText("市販品のバーコード")).toBeVisible();
  await expect(page.getByText("そのままレジで使えます",{exact:true})).toBeVisible();
  await page.getByLabel("商品名",{exact:true}).fill("合成クッキー");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("カテゴリー",{exact:true}).selectOption("new");
  await page.getByRole("button",{name:/食品.*お弁当/}).click();
  await expect(page.getByLabel(/新しいカテゴリー名/)).toHaveValue("食品");
  await page.screenshot({path:info.outputPath("category-choices.png")});
  await page.getByLabel(/新しいカテゴリー名/).fill("お菓子");
  await b("保存する").click();
  await expect(page.getByText("合成クッキー",{exact:true})).toBeVisible();
  await expect(page.getByText("QR",{exact:true})).toHaveCount(0);
  await b("レジ").click();await b("商品一覧から追加").click();
  await page.getByText("合成クッキー",{exact:true}).filter({visible:true}).click();
  for(const [width,height] of [[320,568],[360,640],[375,667],[844,390]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>b("会計へ進む").evaluate(el=>{
      const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.bottom<=innerHeight-60&&r.top>=0&&Boolean(hit&&el.contains(hit));
    })).toBe(true);
  }
  await page.setViewportSize({width:375,height:667});
  await b("会計へ進む").click();
  const reminder=page.getByRole("dialog",{name:"本日の営業開始",exact:true});
  await expect(reminder).toBeVisible();
  await page.screenshot({path:info.outputPath("opening-reminder.png")});
  await reminder.getByRole("button",{name:"今回は使わない"}).click();
  await expect(page.getByRole("heading",{name:"お支払い",exact:true})).toBeVisible();
  await expect(reminder).toBeHidden();
  await b("戻る").click();
  await b("会計へ進む").click();
  await expect(page.getByRole("heading",{name:"お支払い",exact:true})).toBeVisible();
  await expect(reminder).toBeHidden();
});

test("営業開始を選ぶと既存の営業開始フォームから会計に戻りカートを維持",async({page})=>{
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("釣銭確認の商品");
  await page.getByLabel("価格（円）").fill("200");await b("保存する").click();
  await b("レジ").click();await b("商品一覧から追加").click();
  await page.getByText("釣銭確認の商品",{exact:true}).filter({visible:true}).click();
  await b("会計へ進む").click();
  await page.getByRole("dialog",{name:"本日の営業開始"}).getByRole("button",{name:"営業を開始する"}).click();
  await expect(page.getByRole("heading",{name:"レジ締め",exact:true})).toBeVisible();
  await page.getByLabel("担当者名").fill("合成担当者");
  await page.getByLabel("お釣り用の現金（円）").fill("1000");
  await b("営業開始").click();
  await expect(page.getByRole("heading",{name:"お支払い",exact:true})).toBeVisible();
  await expect(page.getByText("¥200",{exact:true}).first()).toBeVisible();
  await b("丁度").click();await b("会計を完了").click();
  await expect(page.getByText(/会計完了/).first()).toBeVisible();
  await b("売上").click();
  await expect(page.getByRole("button",{name:/レジ締め.*営業中/})).toBeVisible();
});

test("クラウド保存案内と店舗名20文字、インストール案内の再表示",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",configurable:true});
    Object.defineProperty(navigator,"standalone",{value:false,configurable:true});
  });
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(b("追加案内を閉じる")).toBeVisible();
  await b("追加案内を閉じる").click();await page.reload();
  await expect(b("商品一覧から追加")).toBeVisible();await expect(b("追加案内を閉じる")).toHaveCount(0);
  await b("設定").click();await expect(page.locator(".settings-storage-source").getByText("この端末に保存",{exact:true}).filter({visible:true})).toBeVisible();
  await expect(page.locator(".settings-storage-source").getByText(/大切なデータを、クラウドに/)).toBeVisible();
  await b("共有店舗に切り替える").click();await expect(b("Googleで管理者ログイン")).toBeVisible();
  await b("戻る").click();await b("ホーム画面への追加方法").click();
  await expect(page.getByRole("dialog",{name:/ホーム画面に追加して/})).toBeVisible();
  await page.getByRole("dialog",{name:/ホーム画面に追加して/}).getByRole("button",{name:"閉じる"}).click();
  await b("店舗情報").click();
  const field=page.getByLabel(/店舗名/).first(),save=b("保存する");
  await field.fill("あ".repeat(21));await expect(save).toBeDisabled();
  const valid="👩‍👩‍👦".repeat(20);await field.fill(valid);await expect(save).toBeEnabled();await save.click();
  await expect(page.locator(".shop-select")).toContainText(valid);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
