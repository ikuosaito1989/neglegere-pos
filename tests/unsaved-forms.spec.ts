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
 await b("編集を続ける").click();await expect(name).toHaveValue("未保存");
 await name.fill("");await b("戻る").click();await expect(b("商品を登録")).toBeVisible();await expect(confirm).not.toBeVisible();
 await b("商品を登録").click();await name.fill("画像付き商品");await price.fill("500");
 await page.getByLabel("商品写真").setInputFiles({name:"sample.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic")});
 await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
 await b("戻る").click();await expect(confirm).toBeVisible();
 await page.keyboard.press("Escape");await expect(confirm).not.toBeVisible();
 await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
 await page.emulateMedia({colorScheme:"dark"});
 // iPhone-style swipe outside controls invokes the same confirmation.
 const pane=page.locator("main[aria-label=商品]");
 const pos=await pane.boundingBox();expect(pos).not.toBeNull();
 const client=await context.newCDPSession(page);
 const x=pos!.x+40,y=pos!.y+25;
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+150,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
 await client.detach();
 await expect(confirm).toBeVisible();await b("編集を続ける").click();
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
 const method=page.getByLabel("決済方法",{exact:true}),name=page.getByLabel("表示名");
 await name.fill("試験決済");
 await method.selectOption("楽天ペイ");await expect(confirm).toBeVisible();await b("編集を続ける").click();
 await expect(method).toHaveValue("PayPay");await expect(name).toHaveValue("試験決済");
 await method.selectOption("楽天ペイ");await b("破棄して戻る").click();await expect(method).toHaveValue("楽天ペイ");
 await name.fill("保存済み試験決済");
 await page.getByLabel("QRコード画像").setInputFiles({name:"qr.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic")});
 await b("決済方法を保存").click();await expect(page.getByRole("status")).toContainText("決済方法を保存しました");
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
 await expect(confirm).toBeVisible();await b("編集を続ける").click();
 await expect(form.getByLabel("商品名")).toHaveValue("仮の品");
 await page.keyboard.press("Escape");await b("破棄して戻る").click();
 await expect(form).not.toBeVisible();await expect(page.getByRole("region",{name:"カート"})).not.toContainText("仮の品");
});
