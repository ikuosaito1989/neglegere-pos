/* Run against a LOCAL demo instance. Never opens the production POS or a real store. */
const {chromium}=require("playwright");
const fs=require("node:fs"), sharp=require("sharp");
(async()=>{
 const port=Number(process.env.MANUAL_LOCAL_PORT||3000); if(!Number.isInteger(port)||port<1||port>65535) throw Error("Invalid local port");
 const args=["--no-sandbox","--disable-dev-shm-usage","--single-process"];
 const browser=await chromium.launch({executablePath:process.env.MANUAL_CHROMIUM||undefined,args});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"ja-JP"});
  await page.route("**/*", route=>new URL(route.request().url()).hostname==="127.0.0.1"?route.continue():route.abort());
  await page.goto("http://127.0.0.1:"+port);await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const b=s=>page.getByRole("button",{name:s,exact:true}),h=s=>page.getByRole("heading",{name:s,exact:true});
  const section=s=>h(s).locator("xpath=ancestor::section[1]");
  fs.mkdirSync("public/manual-shots",{recursive:true});
  const shot=async(id,locator,frame=false)=>{await locator.scrollIntoViewIfNeeded();const image=frame?await page.screenshot({animations:"disabled"}):await locator.screenshot({animations:"disabled"});
    await sharp(image).webp({quality:83}).toFile("public/manual-shots/"+id+".webp");console.log(id);};
  await b("商品").click();await b("商品を登録").click();await page.locator("input[name=name]").fill("手作りポーチ");await page.locator("input[name=price]").fill("500");await page.locator("input[name=stock]").fill("5");await shot("new-product",page.locator("input[name=name]"),true);
  await b("保存する").click();await page.getByText("手作りポーチ",{exact:true}).waitFor();await page.getByText("CSV 入出力",{exact:true}).click();await shot("csv",page.getByText("CSV 入出力",{exact:true}).locator("xpath=.."));
  await b("バーコード").click();await b("変更").click();await shot("choose-print",page.getByRole("dialog"));await b("完了").click();
  await b("設定").click();
  await b("アップデートを確認").waitFor();await shot("update",page.locator("main footer"));
  for(const [id,title] of [["backup","バックアップ"],["theme","画面テーマ"],["sound","スキャン音"],["join","店舗に参加する"]]){
    await b(title).click(); if(id==="sound")await page.getByRole("slider",{name:"スキャン音量"}).waitFor(); await shot(id,section(title)); await b("戻る").click();
  }
  await b("レジ").click();await b("商品一覧から追加").click();await page.getByRole("button",{name:/手作りポーチ/}).click();await b("保留").click();await page.getByRole("button",{name:/保留中の会計/}).click();await shot("holds",page.getByRole("dialog",{name:"保留中の会計"}));await b("再開").click();
  await b("会計へ進む").click();await b("会計金額を変更").click();await shot("amount",page.getByRole("dialog",{name:"会計金額を変更"}));await b("金額変更を閉じる").click();await b("丁度").click();await b("会計を完了").click();await page.getByRole("status").filter({hasText:"会計完了"}).waitFor();
  await b("売上").click();await shot("sales",section("本日の売上"));await shot("reports",section("帳票出力"));await page.getByRole("button",{name:/レジ締め/}).click();await shot("cash",section("レジ締め"));await page.getByLabel("担当者名").fill("販売担当");await page.getByLabel("釣銭準備金").fill("1000");await b("営業開始").click();await shot("cash-close",page.getByLabel("実際の現金残高").locator("xpath=ancestor::form[1]"));
  await b("戻る").click();await section("売上履歴").locator("summary").first().click();await b("商品を返品").click();await shot("returns",page.getByLabel("返品する商品",{exact:true}));await page.getByRole("button",{name:/返品数量を増やす/}).click();await b("返品内容を確認").click();await shot("return-confirm",page.getByLabel("返品の確認",{exact:true}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
