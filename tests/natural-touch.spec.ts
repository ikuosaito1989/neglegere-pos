import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page,type CDPSession,type Locator} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";

const button=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
async function product(p:Page){
  await skipOptionalCashOpening(p);await p.goto("/");
  await button(p,"商品").click();await button(p,"商品を登録").click();
  await p.getByLabel("商品名",{exact:true}).fill("長押しテスト");
  await p.getByLabel("価格（円）").fill("300");await button(p,"保存する").click();
  await expect(p.locator(".product-swipe-content")).toHaveAttribute("aria-haspopup","dialog");
}
async function start(c:CDPSession,target:Locator){
  await target.scrollIntoViewIfNeeded();
  // The retained list can already contain both rows while React is still
  // completing the save and restoring the list position. A real user cannot
  // start long-press until the intended row receives input. Wait for that
  // observable condition, never a fixed post-save sleep or a synthetic click.
  if(await target.evaluate(n=>n.matches(".product-swipe-content"))){
    await expect(target).toHaveAttribute("aria-haspopup","dialog");
    await target.click({trial:true});
  }
  let point:{x:number;y:number;id:number}|undefined;
  await expect.poll(async()=>{
    const hit=await target.evaluate(el=>{
      const b=el.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      return b.width&&b.height&&!el.closest("[hidden],[inert]")&&el.contains(document.elementFromPoint(x,y))?{x,y,id:1}:null;
    });
    point=hit??undefined;return Boolean(point);
  },{message:"gesture target center must receive the actual touch"}).toBe(true);
  if(!point)throw Error("touch target missing");
  await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});return point;
}
async function end(c:CDPSession){await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}
async function hold(p:Page,c:CDPSession,target:Locator){await start(c,target);await p.waitForTimeout(640);await end(c);}
async function pull(c:CDPSession,target:Locator,dy:number){
  const point=await start(c,target);
  for(let n=1;n<=4;n++)await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...point,y:point.y+dy*n/4}]});
  await end(c);
}

test("商品長押しは編集・複製だけを開き、短押しと横移動・複数指・取消を分離する",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP");
  await page.setViewportSize({width:320,height:720});
  await product(page);
  const row=page.locator(".product-swipe-content"),menu=page.getByRole("dialog",{name:"長押しテストの操作"});
  const originalId=await row.locator("..").getAttribute("data-product-id");
  expect(originalId).toBeTruthy();
  const original=page.locator(`.product-swipe-row[data-product-id=${JSON.stringify(originalId)}] .product-swipe-content`);
  const c=await context.newCDPSession(page);
  await hold(page,c,original);await expect(menu).toBeVisible();
  await expect(menu.getByRole("button",{name:"削除"})).toHaveCount(0);
  await menu.getByRole("button",{name:"複製",exact:true}).click();
  await expect(page.getByText("新規商品",{exact:true})).toBeVisible();
  await expect(page.getByLabel("商品名",{exact:true})).toHaveValue("長押しテスト（コピー）");
  await button(page,"保存する").click();
  await expect(page.locator(".product-swipe-content")).toHaveCount(2);
  const copy=page.locator(".product-swipe-content").filter({has:page.getByText("長押しテスト（コピー）",{exact:true})});
  await expect(copy).toHaveAttribute("aria-haspopup","dialog");
  expect(await copy.locator("..").getAttribute("data-product-id")).not.toBe(originalId);
  await expect(original.getByText("長押しテスト",{exact:true})).toBeVisible();
  await expect(page.locator(".loading-overlay[data-loading]")).toHaveCount(0);
  await hold(page,c,original);await expect(menu).toBeVisible();
  await menu.getByRole("button",{name:"商品操作を閉じる"}).click();
  await expect(menu).toBeHidden();
  const pt=await start(c,original);await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...pt,x:pt.x-52}]});
  await page.waitForTimeout(640);await end(c);await expect(menu).toBeHidden();
  await expect(original.locator("..")).toHaveAttribute("data-open","");
  await page.keyboard.press("Escape");
  await original.evaluate(el=>el.focus());
  await page.keyboard.press("ArrowRight");
  await expect(original.locator("..")).not.toHaveAttribute("data-open","");
  const p=await start(c,original);await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[p,{x:10,y:10,id:2}]});
  await page.waitForTimeout(640);await c.send("Input.dispatchTouchEvent",{type:"touchCancel",touchPoints:[]});
  await expect(menu).toBeHidden();await expect(page.getByText("商品を編集",{exact:true})).toBeHidden();
  await original.tap();await expect(page.getByText("商品を編集",{exact:true})).toBeVisible();
});

test("長押しメニューはキーボードからも開け、編集導線と取消を保持",async({page})=>{
  await page.setViewportSize({width:320,height:720});await product(page);
  const row=page.locator(".product-swipe-content"),menu=page.getByRole("dialog",{name:"長押しテストの操作"});
  await row.focus();await page.keyboard.press("Shift+F10");await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");await expect(menu).toBeHidden();await expect(row).toBeFocused();
  await row.focus();await page.keyboard.press("Shift+F10");await menu.getByRole("button",{name:"編集",exact:true}).click();
  await expect(page.getByText("商品を編集",{exact:true})).toBeVisible();
});

test("キーボード表示中は会計メモの下引きが先に入力を閉じ、入力値や未保存確認を保持",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP, OS keyboard events simulated");
  await page.setViewportSize({width:390,height:844});await product(page);
  await button(page,"レジ").click();await button(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"長押しテスト");await button(page,"会計へ進む").click();
  await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();
  const sheet=page.getByRole("dialog",{name:"会計メモ・値引き理由"}),memo=sheet.getByLabel("会計メモ",{exact:true});
  await memo.fill("IMEと未保存を保持");
  await page.evaluate(()=>window.dispatchEvent(new Event("pos:native-keyboard-show")));
  await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
  const c=await context.newCDPSession(page);
  await pull(c,sheet.locator(".pos-sheet-grip"),115);
  await expect(sheet).toBeVisible();await expect(memo).toHaveValue("IMEと未保存を保持");
  await expect(memo).not.toBeFocused();
  await page.evaluate(()=>window.dispatchEvent(new Event("pos:native-keyboard-hide")));
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-keyboard-open","");
  await pull(c,sheet.locator(".pos-sheet-grip"),115);
  const guard=page.getByRole("dialog",{name:"変更を破棄しますか？"});await expect(guard).toBeVisible();
  await guard.getByRole("button",{name:"編集を続ける"}).click();await expect(memo).toHaveValue("IMEと未保存を保持");
});

test("Web視覚領域が縮んだ入力中、余白タップは値を残してキーボードだけ閉じる",async({page,browserName})=>{
  test.skip(browserName!=="chromium","Web visualViewport size simulation");
  await page.setViewportSize({width:320,height:720});await page.goto("/");
  await button(page,"商品").click();await button(page,"商品を登録").click();
  const input=page.getByLabel("商品名",{exact:true});await input.fill("キーボード保持");
  await page.evaluate(()=>{const v=window.visualViewport!;Object.defineProperty(v,"height",{configurable:true,value:v.height-200});v.dispatchEvent(new Event("resize"));});
  await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
  await page.getByRole("heading",{name:"新規商品"}).tap();
  await expect(input).not.toBeFocused();await expect(input).toHaveValue("キーボード保持");
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-keyboard-open","");
  await expect(button(page,"保存する")).toBeVisible();
});
