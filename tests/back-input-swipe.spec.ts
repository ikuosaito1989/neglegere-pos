import {test,expect,type Page,type Locator} from "@playwright/test";

const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
async function flickOn(page:Page,target:Locator,{hold=0,dx=75,dy=0}={}){
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await target.scrollIntoViewIfNeeded();
  let point:{x:number;y:number}|null=null;
  await expect.poll(async()=>{
    point=await target.evaluate((el,{dx,dy})=>{
      // Detail entry may restore scroll after the first locator bring-into-view;
      // sample the actual visible input after that commit rather than stale geometry.
      const findPoint=()=>{
        const rect=el.getBoundingClientRect();
        for(const vertical of [.5,.35,.65,.2,.8])for(const fraction of [.4,.3,.55,.2]){
          const x=rect.left+rect.width*fraction,y=rect.top+rect.height*vertical;
          if(x>=33&&x+dx>=2&&x+dx<=innerWidth-2&&y>1&&y<innerHeight-1&&y+dy>1&&y+dy<innerHeight-1&&el.contains(document.elementFromPoint(x,y)))return {x,y};
        }
        return null;
      };
      const point=findPoint();
      if(point)return point;
      el.scrollIntoView({block:"center",behavior:"instant"});
      return findPoint();
    },{dx,dy});
    return Boolean(point);
  },{message:"input/label gesture must hit its real visible control",timeout:8000}).toBe(true);
  if(!point)throw Error("input touch point missing");
  const touchPoint=point as {x:number;y:number};
  const client=await page.context().newCDPSession(page);
  const base=Date.now()/1000-(hold+100)/1000-.2;
  try{
    await client.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:base,touchPoints:[touchPoint]});
    // Event-time hold tests a deliberate slow contact with no native text
    // selection. Actual selected text and IME are independently protected.
    await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+(hold+25)/1000,touchPoints:[{x:touchPoint.x+dx*.25,y:touchPoint.y+dy*.25}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+(hold+80)/1000,touchPoints:[{x:touchPoint.x+dx,y:touchPoint.y+dy}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchEnd",timestamp:base+(hold+90)/1000,touchPoints:[]});
  }finally{await client.detach();}
}
async function openInfo(page:Page){
  await b(page,"店舗情報").click();
  const pane=page.locator(".store-info-screen");
  await expect(pane.getByRole("heading",{name:"店舗情報",exact:true})).toBeVisible();
  await expect(pane.getByRole("textbox",{name:"店舗名",exact:true})).toBeEnabled();
  return pane;
}
for(const installed of [false,true])test("店舗情報の通常入力・長い接触後の右フリックと未保存保護 "+(installed?"standalone":"Web"),async({page,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP");
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  if(installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
  await page.route("https://opendata.neglegere.com/**",r=>r.abort());
  await page.goto("/");
  await b(page,"設定").click();
  let pane=await openInfo(page);
  // An existing unfocused name field is a valid physical starting surface.
  await flickOn(page,pane.getByRole("textbox",{name:"店舗名",exact:true}));
  await expect(pane).toHaveCount(0);
  pane=await openInfo(page);
  const postal=pane.getByRole("textbox",{name:"郵便番号",exact:true});
  await expect(postal).not.toBeFocused();
  // Numeric inputMode on a text field is not a number spinner. A slow
  // contact followed by an actual clear right movement still returns.
  await flickOn(page,postal,{hold:450});
  await expect(pane).toHaveCount(0);
  pane=await openInfo(page);
  const address=pane.getByRole("textbox",{name:"町名・番地",exact:true});
  await address.click();await expect(address).toBeFocused();
  await address.fill("合成住所");
  await address.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,4));
  expect(await address.evaluate(el=>[(el as HTMLInputElement).selectionStart,(el as HTMLInputElement).selectionEnd])).toEqual([0,4]);
  await flickOn(page,address);
  const guard=page.getByRole("dialog",{name:"変更を破棄しますか？"});
  await expect(guard).toHaveCount(0);
  await expect(address).toHaveValue("合成住所");
  await address.evaluate(el=>{(el as HTMLInputElement).setSelectionRange(4,4);el.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));});
  await flickOn(page,address);
  await expect(guard).toHaveCount(0);
  await address.evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
  await address.evaluate(el=>(el as HTMLInputElement).setSelectionRange(4,4));
  await flickOn(page,address,{hold:450,dx:25,dy:75});
  await expect(guard).toHaveCount(0);await expect(address).toHaveValue("合成住所");
  await address.focus();await address.evaluate(el=>(el as HTMLInputElement).setSelectionRange(4,4));
  await flickOn(page,address,{hold:450});
  await expect(guard).toBeVisible();
  await guard.getByRole("button",{name:"編集を続ける",exact:true}).click();
  await expect(guard).toHaveCount(0);
  await expect(address).toHaveValue("合成住所");
  const phone=pane.getByRole("textbox",{name:"電話番号",exact:true});
  await phone.click();await expect(phone).toBeFocused();await phone.fill("05000000000");await expect(phone).toHaveValue("05000000000");await phone.evaluate(el=>(el as HTMLInputElement).setSelectionRange(11,11));
  await flickOn(page,phone,{hold:450});
  await expect(guard).toBeVisible();
  await guard.getByRole("button",{name:"編集を続ける",exact:true}).click();
  await expect(guard).toHaveCount(0);
  await expect(phone).toHaveValue("05000000000");await expect(address).toHaveValue("合成住所");
  await phone.fill("");await expect(phone).toHaveValue("");await address.fill("");await expect(address).toHaveValue("");await address.blur();
  // A clean ordinary input must return without a stale guard; no save.
  await flickOn(page,address,{hold:450});await expect(pane).toHaveCount(0);
  pane=await openInfo(page);await expect(pane.getByRole("textbox",{name:"町名・番地",exact:true})).toHaveValue("");
  await expect(pane.getByRole("textbox",{name:"電話番号",exact:true})).toHaveValue("");
});
test("商品メモtextareaからの戻りは入力のみ保持して既存確認",async({page,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP");
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");await b(page,"商品").click();await b(page,"商品を登録").click();
  const memo=page.locator("textarea.product-memo");
  await expect(memo).toBeVisible();
  await memo.click();await expect(memo).toBeFocused();
  await memo.fill("合成メモ");await memo.evaluate(el=>(el as HTMLTextAreaElement).setSelectionRange(4,4));
  await flickOn(page,memo,{hold:450});
  const guard=page.getByRole("dialog",{name:"変更を破棄しますか？"});
  await expect(guard).toBeVisible();
  await guard.getByRole("button",{name:"編集を続ける",exact:true}).click();
  await expect(guard).toHaveCount(0);
  await expect(memo).toHaveValue("合成メモ");
});

test("数値スピナー・選択・音量・ファイル入力の専用操作は横戻りに奪われない",async({page,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP");
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await b(page,"商品").click();await b(page,"商品を登録").click();
  await page.getByRole("textbox",{name:"商品名",exact:true}).fill("合成商品");
  await page.getByLabel("価格（円）").fill("100");await b(page,"保存する").click();
  await b(page,"バーコード").click();
  const kind=page.getByRole("combobox",{name:"種類",exact:true});
  await kind.selectOption("QRミニラベル");
  await page.getByLabel("ラベルサイズ").selectOption("カスタム");
  const size=page.getByRole("spinbutton",{name:/一辺（mm）/});
  await size.fill("25.5");
  await flickOn(page,size);
  await expect(page.getByRole("main",{name:"バーコード",exact:true})).toBeVisible();
  await expect(size).toHaveValue("25.5");
  await flickOn(page,kind);
  await expect(page.getByRole("main",{name:"バーコード",exact:true})).toBeVisible();
  await expect(kind).toHaveValue("QRミニラベル");
  await b(page,"設定").click();await b(page,"スキャン音").click();
  const toggle=page.getByLabel("読み取り時に音を鳴らす");
  if(!await toggle.isChecked())await toggle.check();
  const slider=page.getByRole("slider",{name:"スキャン音量"});
  await expect(slider).toBeEnabled();await flickOn(page,slider);
  await expect(page.getByRole("region",{name:"スキャン音"})).toBeVisible();
  await b(page,"戻る").click();await b(page,"バックアップ").click();
  const file=page.getByLabel("ファイルから復元",{exact:true});
  let chooser=false;page.on("filechooser",()=>{chooser=true;});
  await flickOn(page,file);
  await expect(page.getByRole("heading",{name:"バックアップ",exact:true})).toBeVisible();
  expect(await file.evaluate(el=>(el as HTMLInputElement).files?.length)).toBe(0);
  expect(chooser).toBe(false);
});
