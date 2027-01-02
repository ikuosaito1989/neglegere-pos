import {test,expect} from "@playwright/test";
import Papa from "papaparse";
import {readFile} from "node:fs/promises";
import {skipOptionalCashOpening} from "./support/cash-opening";
test("会計ソフト仕訳CSVは売上から出力し、通常帳票を残して重複出力を警告する",async({page})=>{
  // Create the exact same synthetic 110-yen, 8% tax, 2-yen
  // discounted sale via the real app instead of opening IndexedDB while
  // Dexie is initialising/upgrading it. No external store or real data.
  await skipOptionalCashOpening(page);
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("商品").click();
  await btn("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成商品");
  await page.getByLabel("価格（円）").fill("110");
  await page.getByLabel("税込価格の税率").selectOption("8");
  await page.getByLabel("在庫を管理しない").check();
  await btn("保存する").click();
  await expect(page.getByText("合成商品",{exact:true})).toBeVisible();
  await btn("レジ").click();
  await btn("商品一覧から追加").click();
  await page.getByRole("button",{name:/^合成商品 No\./}).click();
  await page.getByLabel("値引き（円）").fill("2");
  await btn("会計へ進む").click();
  await btn("丁度").click();
  await btn("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await btn("売上").click();
  await expect(btn("PDFを保存")).toBeVisible();await expect(btn("CSVを保存")).toBeVisible();
  await btn("会計ソフト向け仕訳CSV").click();
  const modal=page.getByRole("dialog",{name:"会計ソフト向け仕訳CSV"});
  await expect(modal).toBeVisible();
  await modal.getByRole("button",{name:"集計・出力内容を確認"}).click();
  await expect(modal.getByText("対象 1 件")).toBeVisible();
  await expect(modal.getByText("差引合計")).toBeVisible();
  await expect(modal.getByRole("link",{name:"マネーフォワードの税区分一覧を見る"})).toHaveAttribute("href","https://biz.moneyforward.com/support/account/faq/service/s15.html");
  await expect(modal.getByRole("link",{name:"マネーフォワードの税区分一覧を見る"})).toHaveAttribute("target","_blank");
  await expect(modal.getByText("税区分は、会計ソフトで消費税の扱いを指定する名前です。8%・10%の初期値は一般的な課税売上・返品向けです。")).toBeVisible();
  await expect(modal.getByLabel("売上の税区分")).toHaveValue("課売 (軽)8%");
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toBeDisabled();
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toHaveAccessibleDescription("科目・税区分・期間の確認をオンにしてください。");
  await expect(modal.getByLabel("科目・税区分・期間を確認しました")).toHaveAttribute("aria-required","true");
  const tax=modal.getByLabel("売上の税区分");
  await expect(tax).toHaveAttribute("aria-required","true");
  await tax.fill("");
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toHaveAccessibleDescription("勘定科目・税区分の入力を確認してください。");
  await tax.fill("課売 (軽)8%");
  await modal.getByLabel("科目・税区分・期間を確認しました").check();
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toBeEnabled();
  const d=page.waitForEvent("download");await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
  const file=await d;expect(file.suggestedFilename()).toMatch(/ぽす_仕訳_mf/);
  const rows=Papa.parse<string[]>(await readFile(await file.path() as string,"utf8"),{skipEmptyLines:true}).data;
  expect(rows).toHaveLength(2);expect(rows[0]).toHaveLength(27);
  expect(rows[1][2]).toBe("現金");expect(rows[1][8]).toBe("108");expect(rows[1][10]).toBe("売上高");expect(rows[1][16]).toBe("108");
  await expect(modal.getByText(/出力履歴と重複しています/)).toBeVisible();
  await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
  await expect(page.getByRole("dialog",{name:"確認"})).toContainText("二重計上");
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"キャンセル"}).click();
  // Same immutable source rows through both other supported import formats.
  for(const format of ["freee","yayoi"] as const){
    await modal.getByLabel("出力形式").selectOption(format);
    await expect(modal.getByRole("link",{name:"マネーフォワードの税区分一覧を見る"})).toHaveCount(0);
    if(format==="freee"){
      await expect(modal.getByRole("link",{name:"freeeの税区分一覧・選び方を見る"})).toHaveAttribute("href","https://support.freee.co.jp/hc/ja/articles/202848290");
      await expect(modal.getByLabel("売上の税区分")).toHaveValue("課税売上8%（軽）");
    }else{
      await expect(modal.getByRole("link",{name:"freeeの税区分一覧・選び方を見る"})).toHaveCount(0);
      await expect(modal.getByRole("link",{name:"弥生会計の税区分一覧を見る"})).toHaveAttribute("href","https://support.yayoi-kk.co.jp/faq_Subcontents.html?grade_id=Std&page_id=18111");
      await expect(modal.getByRole("link",{name:"弥生会計 Nextの税区分を見る"})).toHaveAttribute("href","https://support.yayoi-kk.co.jp/subcontents.html?page_id=29612");
    }
    await modal.getByLabel("科目・税区分・期間を確認しました").check();
    const event=page.waitForEvent("download");
    await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
    const confirm=page.getByRole("dialog",{name:"確認"});
    await expect(confirm).toContainText("二重計上");
    await confirm.getByRole("button",{name:"続ける",exact:true}).click();
    const csv=await event;
    const decoded=new TextDecoder(format==="yayoi"?"shift_jis":"utf-8").decode(await readFile(await csv.path() as string));
    const parsed=Papa.parse<string[]>(decoded,{skipEmptyLines:true}).data;
    expect(parsed.every(row=>row.length===(format==="yayoi"?25:16))).toBe(true);
    expect(decoded).toContain("売上高");expect(decoded).toContain("現金");expect(decoded).toContain("108");
  }
  await modal.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect(btn("PDFを保存")).toBeVisible();
});

// Playwright WebKit can send SW-controlled cross-origin fetches outside the
// route interceptor. Disable SW only in this synthetic remote fixture.
test.describe("共有店舗の合成仕訳API",()=>{
  test.use({serviceWorkers:"block"});
  test("共有店舗の仕訳は現在の権限・店舗・保存状態に限定する",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"合成会計店舗",role:"owner"},now=Date.now();
  const other=crypto.randomUUID();let role:"owner"|"cashier"="owner";
  const sale={id:"synthetic-shared-sale",createdAt:now,updatedAt:now,total:220,paid:220,discount:0,method:"現金",void:false};
  const item={id:"synthetic-shared-item",createdAt:now,updatedAt:now,saleId:sale.id,productId:"P1111111111111111",name:"合成商品",price:220,taxRate:10,quantity:1,tracked:false,net:220};
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action}=route.request().postDataJSON();
    const scoped={...store,role};
    if(action==="account")return route.fulfill({headers,json:{owner:role==="owner",stores:[scoped],members:[],invitations:[],deltaSync:true,offlineCheckout:true}});
    if(action==="read")return route.fulfill({headers,json:{role,version:1,cursor:"v1",serverTime:Date.now(),data:{products:[],sales:role==="owner"?[sale]:[],saleItems:role==="owner"?[item]:[]},deleted:{}}});
    return route.fulfill({status:503,headers,json:{error:"合成テストでは送信しません"}});
  });
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","b".repeat(64));},store.id);
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(b("売上")).toBeEnabled({timeout:30000});
  await b("売上").click();await b("会計ソフト向け仕訳CSV").click();
  const dialog=page.getByRole("dialog",{name:"会計ソフト向け仕訳CSV"});
  await dialog.getByRole("button",{name:"集計・出力内容を確認"}).click();
  await expect(dialog.getByText("対象 1 件")).toBeVisible({timeout:30000});
  await expect(dialog.getByText("¥220",{exact:true}).first()).toBeVisible();
  await page.evaluate(id=>{localStorage.setItem("pos.remote",id);window.dispatchEvent(new StorageEvent("storage",{key:"pos.remote",newValue:id}));},other);
  await expect(dialog).toBeHidden();
  role="cashier";await page.reload();
  await expect(b("売上")).toBeDisabled({timeout:30000});
  await expect(b("会計ソフト向け仕訳CSV")).toHaveCount(0);
});

});
