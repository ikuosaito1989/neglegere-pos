import {test,expect} from "@playwright/test";
import QR from "qrcode";

test("未保存商品：初期値復帰、画像、タブ、戻る、削除承認後のみ破棄",async({page,context})=>{
 await page.setViewportSize({width:375,height:667});
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
 await b("商品").click();await b("商品を登録").click();
 const name=page.getByLabel("商品名",{exact:true}),price=page.getByLabel("価格（円）");
 await name.fill("未保存");
 await b("レジ").click();await expect(confirm).toBeVisible();
 await expect(confirm.getByRole("button",{name:"編集を続ける"})).toBeFocused();
 await confirm.getByRole("button",{name:"編集を続ける",exact:true}).click();
 await expect(page.locator("dialog.confirmation-dialog[open]")).toHaveCount(0);
 await expect(name).toHaveValue("未保存");await expect(name).toBeEditable();
 await name.click();await name.fill("");await expect(name).toHaveValue("");await b("戻る").click();await expect(b("商品を登録")).toBeVisible();await expect(confirm).not.toBeVisible();
 await b("商品を登録").click();await name.fill("画像付き商品");await price.fill("500");
 await page.getByLabel("商品写真").setInputFiles({name:"sample.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic")});
 await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
 await b("戻る").click();await expect(confirm).toBeVisible();
 await page.keyboard.press("Escape");await expect(page.locator("dialog.confirmation-dialog[open]")).toHaveCount(0);
 await expect(confirm).not.toBeVisible();
 await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
 await page.emulateMedia({colorScheme:"dark"});
 // iPhone-style swipe outside controls invokes the same confirmation.
 const pane=page.locator("main[aria-label=商品]");
 const heading=await pane.getByRole("heading",{name:"新規商品"}).boundingBox();expect(heading).not.toBeNull();
 const client=await context.newCDPSession(page);
 const x=heading!.x+8,y=heading!.y+heading!.height/2;
 // A short deliberate flick must be fast at release, independent of IPC.
 const at=Date.now()/1000-.15;
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:at,touchPoints:[{x,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:at+.06,touchPoints:[{x:x+150,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",timestamp:at+.08,touchPoints:[]});
 await client.detach();
 await expect(confirm).toBeVisible();await confirm.getByRole("button",{name:"編集を続ける",exact:true}).click();
 await expect(page.locator("dialog.confirmation-dialog[open]")).toHaveCount(0);
 await b("保存する").click();await expect(page.getByRole("button",{name:/画像付き商品/})).toBeVisible();
 await expect(confirm).not.toBeVisible();
 await page.getByRole("button",{name:/画像付き商品/}).click();await b("画像を外す").click();
 await b("戻る").click();await b("破棄して戻る").click();
 await page.getByRole("button",{name:/画像付き商品/}).click();await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
});

test("決済QRの変更を保持または破棄し、保存後と方法変更時を区別",async({page})=>{
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
 await b("設定").click();await b("決済方法").click();
 const method=page.getByRole("combobox").filter({visible:true}),name=page.getByLabel("表示名");
 await name.fill("試験決済");
 await method.selectOption("楽天ペイ");await expect(confirm).toBeVisible();await b("編集を続ける").click();
 await expect(confirm).not.toBeVisible();await expect(method).toHaveValue("PayPay");await expect(name).toHaveValue("試験決済");
 await method.selectOption("楽天ペイ");await b("破棄して戻る").click();await expect(method).toHaveValue("楽天ペイ");
 await name.fill("保存済み試験決済");
 await page.getByLabel("QRコード画像").setInputFiles({name:"qr.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic")});
 await b("決済方法を保存").click();await expect(page.getByRole("status").filter({hasText:"決済方法を保存しました"})).toBeVisible();
 await b("戻る").click();await expect(b("決済方法")).toBeVisible();await expect(confirm).not.toBeVisible();
});

test("会計仮入力ダイアログ：閉じる・キャンセルで保存されず、継続で入力保持",async({page})=>{
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
 await b("レジ").click();await b("未登録商品を追加").click();
 const form=page.getByRole("dialog",{name:"未登録商品を追加"});
 await form.getByLabel("商品名").fill("仮の品");
 await form.getByLabel("単価（円）").fill("300");
 await form.getByRole("button",{name:"閉じる"}).click();
 await expect(confirm).toBeVisible();await confirm.getByRole("button",{name:"編集を続ける",exact:true}).click();
 await expect(page.locator("dialog.confirmation-dialog[open]")).toHaveCount(0);
 await expect(form.getByLabel("商品名")).toHaveValue("仮の品");
 await expect(form.getByLabel("単価（円）")).toHaveValue("300");
 await expect(form.getByLabel("商品名")).toBeEditable();
 await page.keyboard.press("Escape");await expect(confirm).toBeVisible();
 await confirm.getByRole("button",{name:"破棄して戻る",exact:true}).click();
 await expect(form).not.toBeVisible();await expect(page.getByRole("region",{name:"カート"})).not.toContainText("仮の品");
});

test("店舗切替では破棄承認まで元の店舗の未保存内容を維持",async({page})=>{
 test.setTimeout(120000);
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 await page.locator(".shop-select").click();await b("店舗管理").click();
 await b("店舗を追加").click();
 const screen=page.locator(".shop-management-screen");
 await expect(screen.getByRole("heading",{name:"店舗を追加",exact:true})).toBeVisible();
 await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
 const shopName=screen.getByRole("textbox",{name:"店舗名",exact:true});
 await shopName.fill("検証支店");await expect(shopName).toHaveValue("検証支店");
 await Promise.all([page.waitForNavigation(),screen.getByRole("button",{name:"追加して切り替え",exact:true}).click()]);
 await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
 await expect(page.locator(".shop-select")).toContainText("検証支店");
 await b("商品").click();await b("商品を登録").click();
 const name=page.getByLabel("商品名",{exact:true});await name.fill("支店の未保存商品");
 await page.locator(".shop-select").click();await b("店舗1").click();
 await b("編集を続ける").click();await expect(name).toHaveValue("支店の未保存商品");
 await expect(page.locator(".shop-select")).toContainText("検証支店");
 await page.locator(".shop-select").click();await b("店舗1").click();
 await Promise.all([page.waitForNavigation(),b("破棄して戻る").click()]);
 await expect(page.locator(".shop-select")).toContainText("店舗1");
 await expect(b("商品を登録")).toBeVisible();
 await expect(page.getByText("支店の未保存商品",{exact:true})).toHaveCount(0);
});

test("確認後の別変更は承認を引き継がない・ブラウザ離脱でも確認",async({page})=>{
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
 await b("商品").click();await b("商品を登録").click();
 const name=page.getByLabel("商品名",{exact:true});await name.fill("元の入力");
 await b("戻る").click();await expect(confirm).toBeVisible();
 // A late input update (e.g. background image processing/recognition) is
 // not covered by consent to discard the original draft.
 await name.evaluate(el=>{
   // Native setter plus bubbling input reflects a real late controlled-field
   // update. Setting only the DOM property can be overwritten by a React render.
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(el,"後の変更");
   el.dispatchEvent(new Event("input",{bubbles:true}));
 });
 await expect(name).toHaveValue("後の変更");
 await b("破棄して戻る").click();await expect(confirm).not.toBeVisible();
 await expect(name).toBeVisible();
 await name.fill("離脱時の入力");
 const native=page.waitForEvent("dialog");
 const leaving=page.evaluate(()=>{location.href="/lp"}).catch(()=>undefined);
 const browserPrompt=await native;expect(browserPrompt.type()).toBe("beforeunload");
 await browserPrompt.dismiss();await leaving;
 await expect(name).toHaveValue("離脱時の入力");
});
