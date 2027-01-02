import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page,type Locator,type CDPSession} from "@playwright/test";
import QR from "qrcode";
import {skipOptionalCashOpening} from "./support/cash-opening";

const button=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
async function setupSale(p:Page){
  await skipOptionalCashOpening(p);await p.goto("/");
  await button(p,"商品").click();await button(p,"商品を登録").click();
  await p.getByLabel("商品名",{exact:true}).fill("シート操作テスト");
  await p.getByLabel("価格（円）").fill("300");
  await button(p,"保存する").click();await expect(p.getByText("シート操作テスト",{exact:true})).toBeVisible();
  await button(p,"レジ").click();await button(p,"商品一覧から追加").click();await selectRegisterPickerProduct(p,"シート操作テスト");
}
async function drag(c:CDPSession,start:Locator,dy:number,dx=0,mid?:()=>Promise<void>,cancel=false){
  const b=await start.boundingBox();if(!b)throw Error("drag target not visible");const x=b.x+b.width/2,y=b.y+b.height/2;
  await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y,id:1}]});
  for(let i=1;i<=4;i++){
    await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+dx*i/4,y:y+dy*i/4,id:1}]});
    if(i===3)await mid?.();
  }
  await c.send("Input.dispatchTouchEvent",{type:cancel?"touchCancel":"touchEnd",touchPoints:[]});
}
for(const width of [320,390]){
  test("会計メモの下スワイプは実際の閉じる操作と同一、入力・取消・割引を保護 "+width,async({page,browserName,context})=>{
    test.skip(browserName!=="chromium","hardware touch event injection requires CDP");
    await page.setViewportSize({width,height:width===320?568:844});
    await setupSale(page);
    const modes=page.getByRole("group",{name:"会計全体の値引き方法"}),yen=modes.getByRole("radio",{name:"金額（円）"}),percent=modes.getByRole("radio",{name:"割引率（%）"});
    const row=page.locator(".cart-discount-row");await row.scrollIntoViewIfNeeded();
    await expect(yen).toBeChecked();await page.getByLabel("値引き（円）").fill("3");
    await percent.click();await expect(percent).toBeChecked();const rate=page.getByLabel("割引（％）");await expect(rate).toHaveValue("");
    await rate.fill("10");await expect(page.getByLabel("合計金額（円）")).toHaveValue("270");await percent.click();await expect(percent).toBeChecked();await expect(rate).toHaveValue("10");
    const a=await yen.boundingBox(),b=await percent.boundingBox(),v=await rate.boundingBox();
    expect(a!.width).toBeGreaterThanOrEqual(44);expect(b!.width).toBeGreaterThanOrEqual(44);expect(v!.x+v!.width).toBeLessThanOrEqual(width);
    expect(Math.abs((a!.y+a!.height/2)-(v!.y+v!.height/2))).toBeLessThan(2);
    await button(page,"会計へ進む").click();await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();
    const sheet=page.getByRole("dialog",{name:"会計メモ・値引き理由"}),grip=sheet.locator(".pos-sheet-grip");
    const c=await context.newCDPSession(page);
    await drag(c,grip,24,2);await expect(sheet).toBeVisible();
    await drag(c,grip,14,80);await expect(sheet).toBeVisible();
    await drag(c,grip,100,0,async()=>{await expect(sheet).toHaveAttribute("data-sheet-dragging","");expect(await sheet.evaluate(n=>parseFloat(getComputedStyle(n).translate.split(" ").at(-1)!))).toBeGreaterThan(0);},true);
    await expect(sheet).toBeVisible();await expect(sheet).not.toHaveAttribute("data-sheet-dragging","");
    const memo=sheet.getByLabel("会計メモ",{exact:true});
    await memo.fill("消さないメモ");await drag(c,memo,85);await expect(sheet).toBeVisible();
    await sheet.evaluate(n=>n.scrollTop=0);
    await drag(c,grip,115);
    const guard=page.getByRole("dialog",{name:"変更を破棄しますか？"});await expect(guard).toBeVisible();
    await guard.getByRole("button",{name:"編集を続ける"}).click();
    await expect(guard).toHaveCount(0);
    await expect(memo).toHaveValue("消さないメモ");
    await expect(sheet).not.toHaveAttribute("data-sheet-motion","");
    await sheet.evaluate(n=>n.scrollTop=0);
    await expect.poll(()=>grip.evaluate(el=>{
      const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })).toBe(true);
    await drag(c,grip,115);await expect(guard).toBeVisible();
    await guard.getByRole("button",{name:"破棄して戻る"}).click();
    await expect(sheet).toBeHidden();await expect(page.locator(".payment-amount-summary")).toContainText("¥270");
    await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();await expect(memo).toHaveValue("");
    // Reopened clean sheet: perform a physically directed flick from the
    // actual heading after native opening/scroll restoration has completed.
    const heading=sheet.getByRole("heading");
    await expect.poll(()=>sheet.evaluate(el=>el.getAnimations().every(animation=>animation.playState!=="running"))).toBe(true);
    await expect(sheet).not.toHaveAttribute("data-sheet-motion","");
    await sheet.evaluate(el=>el.scrollTop=0);
    let point:{x:number;y:number}|null=null;
    await expect.poll(async()=>{
      point=await heading.evaluate(el=>{
        const r=el.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
        return y+110<innerHeight&&el.contains(document.elementFromPoint(x,y))?{x,y}:null;
      });return Boolean(point);
    }).toBe(true);
    if(!point)throw Error("heading touch point missing");
    const {x,y}=point as {x:number;y:number};
    // A 110px/100ms physical flick, independent of shared CI CDP transport
    // latency. Integer coordinates avoid browser-specific subpixel rounding.
    const base=Date.now()/1000-.2;
    await c.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:base,touchPoints:[{x,y,id:1}]});
    for(let i=1;i<=4;i++)await c.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+i*.025,touchPoints:[{x,y:y+Math.round(110*i/4),id:1}]});
    await expect(sheet).toHaveAttribute("data-sheet-dragging","");
    await c.send("Input.dispatchTouchEvent",{type:"touchEnd",timestamp:base+.108,touchPoints:[]});
    await expect(sheet).toBeHidden();
  });
}
test("補助シートの登場演出は操作領域内に収め、開いた直後も閉じられる",async({page})=>{
  await page.addInitScript(()=>{
    const original=Element.prototype.animate;
    Element.prototype.animate=function(...args:Parameters<typeof original>){
      const animation=original.apply(this,args);
      if(this instanceof HTMLDialogElement&&this.hasAttribute("data-sheet-panel")){
        const effect=animation.effect as KeyframeEffect;
        if(effect.getKeyframes().some(frame=>frame.transform==="translateY(7px)"))
          this.dataset.testEntryDuration=String(effect.getComputedTiming().duration);
      }
      return animation;
    };
  });
  await page.goto("/");
  const trigger=page.getByRole("button",{name:/^店舗を切り替える：/});
  await trigger.click();
  const panel=page.getByRole("dialog",{name:"店舗を切り替える"});
  const geometry=await panel.evaluate(node=>{
    const grip=node.querySelector<HTMLElement>(".pos-sheet-grip")!;
    const style=getComputedStyle(node);
    const shift=style.transform==="none"?0:Math.abs(new DOMMatrixReadOnly(style.transform).m42);
    return {height:grip.getBoundingClientRect().height,shift,duration:Number((node as HTMLElement).dataset.testEntryDuration??Infinity)};
  });
  expect(geometry.duration).toBeGreaterThan(0);
  expect(geometry.duration).toBe(260);
  expect(geometry.height).toBeGreaterThanOrEqual(26);
  expect(geometry.shift).toBeLessThan(geometry.height/2);
  await page.keyboard.press("Escape");await expect(panel).toBeHidden();
});
test("店舗シートは動きを減らしてもドラッグで閉じ、切替も外側のタップも発生しない",async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});await page.goto("/");
  const shop=page.getByRole("button",{name:/^店舗を切り替える：/});const before=await shop.textContent();
  await shop.click();const sheet=page.getByRole("dialog",{name:"店舗を切り替える"}),g=sheet.locator(".pos-sheet-grip");
  const box=await g.boundingBox();if(!box)throw Error("missing grip");
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y+100,{steps:4});
  await expect(sheet).toHaveCSS("translate","none");await page.mouse.up();await expect(sheet).toBeHidden();await expect(shop).toHaveText(before!);
  await shop.click();await page.keyboard.press("Escape");await expect(sheet).toBeHidden();await expect(shop).toBeFocused();
});

test("レジの数量・商品値引き・保留・会計金額と商品の画像・絞り込みを下に閉じても状態を変えない",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","CDP touch");
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await setupSale(page);
  const c=await context.newCDPSession(page);
  async function pull(trigger:Locator,name:string){
    await trigger.click();const s=page.getByRole("dialog",{name,exact:true});
    await expect(s).toBeVisible();await drag(c,s.locator(".pos-sheet-grip"),120);await expect(s).toBeHidden();
  }
  await pull(button(page,"シート操作テストの数量を変更"),"数量を変更");
  await pull(button(page,"シート操作テストの商品値引き"),"商品値引き");
  await pull(page.getByRole("button",{name:/^保留中の会計/}),"保留中の会計");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("300");
  await button(page,"会計へ進む").click();await pull(button(page,"会計金額を変更"),"会計金額を変更");
  await expect(page.locator(".payment-amount-summary")).toContainText("¥300");
  await button(page,"商品").click();
  await pull(button(page,"絞り込み・並び替え"),"絞り込み・並び替え");
  await button(page,"商品を登録").click();
  await pull(button(page,"画像を追加"),"画像を追加");
  await expect(page.getByAltText("商品画像プレビュー")).toHaveCount(0);
});

test("インストール案内と写真の読取結果も下へ閉じ、未登録商品を追加しない",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","CDP touch");
  await page.addInitScript(()=>Object.defineProperty(navigator,"userAgent",{value:"iPhone",configurable:true}));
  await page.goto("/");
  await button(page,"追加方法を見る").click();const c=await context.newCDPSession(page);
  const guide=page.locator(".install-guide dialog");await expect(guide).toBeVisible();
  await drag(c,guide.locator(".pos-sheet-grip"),120);await expect(guide).toBeHidden();
  await setupSale(page);
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{const canvas=document.createElement("canvas");canvas.width=320;canvas.height=240;return canvas.captureStream(1);};
  });
  await button(page,"QR・バーコードをスキャン").click();
  const scanner=page.locator(".scanner[data-full=true]");await expect(scanner).toBeVisible();
  await scanner.locator("input[type=file]").setInputFiles({name:"unknown.png",mimeType:"image/png",buffer:await QR.toBuffer("P0000000000000000")});
  const result=page.getByRole("dialog",{name:"スキャン結果"});await expect(result).toContainText("未登録の商品コードです");
  await drag(c,result.locator(".pos-sheet-grip"),120);await expect(result).toBeHidden();await expect(scanner).toBeVisible();
});

test("店舗切替シートの普通の行から下へ閉じ、離指と閉じるボタンは連続した同時間の出口",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","actual touch via CDP");
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>{
    const id="713f4c7b-099d-45cb-a654-58d122e52124";
    localStorage.setItem("neglegere-pos:shop:"+id,JSON.stringify({id,name:"合成支店"}));
  });
  await page.goto("/");
  const trigger=page.getByRole("button",{name:/^店舗を切り替える：/});
  const initial=await trigger.textContent();
  await trigger.click();
  const sheet=page.getByRole("dialog",{name:"店舗を切り替える"}),row=sheet.getByRole("button",{name:"合成支店",exact:true});
  await expect(row).toBeVisible();
  await expect.poll(()=>sheet.evaluate(el=>el.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
  const client=await context.newCDPSession(page);
  type Sample={time:number;top:number;closing:boolean;open:boolean};
  const startTrace=()=>sheet.evaluate(node=>{
    const panel=node as HTMLDialogElement;
    const samples:Sample[]=[];
    const state={samples,start:0,end:0};
    (window as Window&{sheetMotionAudit?:typeof state}).sheetMotionAudit=state;
    const observer=new MutationObserver(()=>{
      if(panel.hasAttribute("data-sheet-closing")&&!state.start)state.start=performance.now();
      if(!panel.open){state.end=performance.now();observer.disconnect();}
    });
    observer.observe(panel,{attributes:true,attributeFilter:["open","data-sheet-closing"]});
    function sample(time:number){
      samples.push({time,top:panel.getBoundingClientRect().top,closing:panel.hasAttribute("data-sheet-closing"),open:panel.open});
      if(panel.open)requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  const readTrace=()=>page.evaluate(()=>(window as Window&{sheetMotionAudit?:{samples:Sample[];start:number;end:number}}).sheetMotionAudit!);
  // Ordinary row is a real hit target, but its store selection must not run.
  await row.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  const geometry=(await row.boundingBox())!;
  const x=geometry.x+geometry.width/2,y=geometry.y+geometry.height/2;
  await expect.poll(()=>page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest("button")?.getAttribute("aria-label"),{x,y})).toBe("合成支店");
  const originalTop=(await sheet.boundingBox())!.y;
  await drag(client,row,30,0,undefined,true);
  await expect(sheet).toBeVisible();
  await expect.poll(async()=>Math.abs((await sheet.boundingBox())!.y-originalTop)).toBeLessThan(1);
  await startTrace();
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y,id:1}]});
  for(let i=1;i<=4;i++)await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y:y+120*i/4,id:1}]});
  await expect(sheet).toHaveAttribute("data-sheet-dragging","");
  const releaseTop=(await sheet.boundingBox())!.y;
  expect(releaseTop-originalTop).toBeGreaterThan(80);
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect(sheet).toBeHidden();
  const swipe=await readTrace();
  expect(swipe.start).toBeGreaterThan(0);expect(swipe.end).toBeGreaterThan(swipe.start);
  const leaving=swipe.samples.filter(s=>s.closing&&s.open);
  expect(leaving.length).toBeGreaterThan(2);
  expect(leaving.every(s=>s.top>=releaseTop-1)).toBe(true);
  expect(leaving.some(s=>s.top>releaseTop+6)).toBe(true);
  await expect(trigger).toHaveText(initial!);
  await expect(page.getByRole("heading",{name:"店舗名を変更"})).toHaveCount(0);
  await trigger.click();await expect(sheet).toBeVisible();
  await expect.poll(()=>sheet.evaluate(el=>el.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
  const entryTop=(await sheet.boundingBox())!.y;
  await startTrace();await sheet.getByRole("button",{name:"閉じる",exact:true}).click();await expect(sheet).toBeHidden();
  const click=await readTrace();
  expect(click.start).toBeGreaterThan(0);expect(click.end).toBeGreaterThan(click.start);
  expect(click.samples.some(s=>s.closing&&s.open&&s.top>entryTop+4)).toBe(true);
  // Both explicit exit and gesture settle have the same declared 260ms
  // duration; scheduler/animation frames may add small wall-clock variance.
  for(const trace of [swipe,click]){const elapsed=trace.end-trace.start;expect(elapsed).toBeGreaterThanOrEqual(200);expect(elapsed).toBeLessThan(900);}
  expect(Math.abs((swipe.end-swipe.start)-(click.end-click.start))).toBeLessThan(200);
  await expect(trigger).toHaveText(initial!);
  await client.detach();
});
