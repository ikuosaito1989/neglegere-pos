import {test,expect,type Page,type Locator} from "@playwright/test";
import {createRequire} from "node:module";
const decodePNG=createRequire(process.cwd()+"/package.json")("pngjs").PNG.sync.read as (bytes:Buffer)=>{width:number;height:number;data:Buffer};
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);
  await page.route("https://neglegere.com/api/pos/help",r=>r.fulfill({status:401,json:{},headers:{"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"}}));
});
const button=(p:Page,n:string)=>p.getByRole("button",{name:n,exact:true});
async function swipe(p:Page,surface:Locator,start=50,y=120,dx=190,dy=0){
  const box=await surface.boundingBox();if(!box)throw Error("missing swipe surface");
  const x=box.x+start,sy=box.y+y;
  const client=await p.context().newCDPSession(p);
  const base=Date.now()/1000-.2;
  const send=(type:"touchStart"|"touchMove"|"touchEnd",offset:number,d:number,time:number)=>client.send("Input.dispatchTouchEvent",{type,timestamp:base+time,touchPoints:type==="touchEnd"?[]:[{x:x+offset,y:sy+d}]});
  await send("touchStart",0,0,0);await send("touchMove",dx*.2,dy*.2,.02);await send("touchMove",dx,dy,.08);await send("touchEnd",0,0,.09);await client.detach();
}
for(const mode of [{name:"375 PWA",w:375,h:667,installed:true},{name:"390 Web",w:390,h:844,installed:false}]){
  test("AI両モード・履歴・マニュアルを右スワイプで階層ごとに戻す "+mode.name,async({page})=>{
    await page.setViewportSize({width:mode.w,height:mode.h});
    if(mode.installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
    await page.goto("/");
    await button(page,"設定").click();
    await button(page,"アカウント管理").click();
    await expect(page.getByRole("heading",{name:"アカウント管理",exact:true})).toBeVisible();
    // Body remains mounted while the full-screen chat dialog is open.
    await button(page,"AIチャット").click();
    const chat=page.locator(".help-chat[data-active]");
    await expect(chat).toBeVisible();
    await page.waitForTimeout(350);
    await swipe(page,chat,50,190,20);await expect(chat).toBeVisible();
    await swipe(page,chat,50,190,15,160);await expect(chat).toBeVisible();
    await swipe(page,chat,5,190);await expect(chat).not.toBeVisible(); // no Apple OS gesture on Chromium
    await button(page,"AIチャット").click();await expect(chat).toBeVisible();
    await expect.poll(()=>chat.evaluate(el=>el.closest("dialog")!.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
    await swipe(page,chat,Math.round(mode.w*.58),190,Math.round(mode.w*.35));await expect(chat).not.toBeVisible();
    await expect(page.getByRole("heading",{name:"アカウント管理",exact:true})).toBeVisible();
    await button(page,"AIチャット").click();
    await page.getByLabel("AIの種類").selectOption("local");
    await expect(chat).toHaveAttribute("data-chat-model","local");
    await button(page,"チャット履歴").click();
    const drawer=page.getByRole("dialog",{name:"チャット履歴",exact:true});
    await expect(drawer).toBeVisible();await page.waitForTimeout(300);
    // Swipe should close only the top-level drawer, not the whole chat.
    const results=await drawer.locator(".thread-results").boundingBox(),d=await drawer.boundingBox();if(!results||!d)throw Error("drawer results missing");
    await swipe(page,drawer,Math.round(d.width*.55),results.y-d.y+8,Math.round(d.width*.37));await expect(drawer).not.toBeVisible();await expect(chat).toBeVisible();
    await swipe(page,chat,Math.round(mode.w*.58),190,Math.round(mode.w*.35));await expect(chat).not.toBeVisible();
    // The underlying state and tab remain intact.
    await expect(page.getByRole("heading",{name:"アカウント管理",exact:true})).toBeVisible();
    await button(page,"戻る").click();
    await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
    const guide=page.getByRole("dialog",{name:"操作マニュアル",exact:true});
    const paper=guide.locator(".op-guide");
    const swipeGuide=async()=>{
      // Use the right half of a passive article/category heading, not the
      // search input which rightfully owns its own text/IME gestures.
      const heading=paper.locator("[data-back-retained-front] .guide-paper h2").first();
      await heading.scrollIntoViewIfNeeded();
      const hb=(await heading.boundingBox())!,pb=(await paper.boundingBox())!;
      const x=pb.x+Math.round(mode.w*.58),y=hb.y+hb.height/2;
      await expect.poll(()=>page.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest("h2"),{x,y})).toBe(true);
      await swipe(page,paper,x-pb.x,y-pb.y,Math.round(mode.w*.35));
    };
    await expect(guide).toBeVisible();await page.waitForTimeout(350);
    await guide.getByRole("link",{name:/商品 登録・在庫/}).click();
    await expect(guide.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
    await guide.getByRole("link",{name:/商品を登録する/,exact:false}).first().click();
    await expect(guide.locator("article")).toBeVisible();
    await page.waitForTimeout(350);await swipeGuide();await expect(guide.locator("article")).toHaveCount(0);await expect(guide.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
    await page.waitForTimeout(350);await swipeGuide();await expect(guide.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
    await page.waitForTimeout(350);await swipeGuide();await expect(guide).not.toBeVisible();
    await expect(button(page,"設定")).toHaveAttribute("aria-current","true");
  });
}
test("直接Webのマニュアル・AIにも同じ戻る動作と入力保護",async({page})=>{
  await page.goto("/manual#article=new-product");
  const paper=page.locator(".op-guide");
  await expect(paper.locator("article")).toBeVisible();
  await swipe(page,paper,50,180);await expect(paper.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
  const q=paper.getByRole("searchbox",{name:"機能名・操作で検索"});
  await q.fill("CSV");
  const search=paper.locator("[data-search-focus]");
  await expect(search).toBeVisible();
  const qbox=await q.boundingBox();const rbox=await paper.boundingBox();if(!qbox||!rbox)throw Error("input missing");
  await q.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,3));
  await swipe(page,paper,qbox.x-rbox.x+qbox.width*.55,qbox.y-rbox.y+qbox.height/2,qbox.width*.35);
  await expect(search).toBeVisible();await expect(q).toHaveValue("CSV");
  await q.evaluate(el=>(el as HTMLInputElement).setSelectionRange(3,3));
  await swipe(page,paper,qbox.x-rbox.x+qbox.width*.55,qbox.y-rbox.y+qbox.height/2,qbox.width*.35);await expect(search).toHaveCount(0);await expect(q).toHaveValue("CSV");
  await swipe(page,paper,50,180);await expect(paper.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
  await page.goto("/help");
  const chat=page.locator(".help-chat[data-active]");await expect(chat).toBeVisible();
  await swipe(page,chat,50,190);await expect(page.locator("body > main")).toBeVisible();
});

test("通常の売上・商品・検索・確認ダイアログも安全な戻る操作",async({page})=>{
  await page.goto("/");
  await button(page,"売上").click();
  await button(page,"売上の詳細を見る").click();
  const sales=page.locator("body > main");
  const title=sales.getByRole("heading",{name:"売上の詳細",exact:true});await expect(title).toBeVisible();await page.waitForTimeout(350);
  const titleBox=await title.boundingBox(),mainBox=await sales.boundingBox();if(!titleBox||!mainBox)throw Error("heading missing");
  await swipe(page,sales,Math.max(42,titleBox.x-mainBox.x+6),titleBox.y-mainBox.y+8);
  await expect(button(page,"売上の詳細を見る")).toBeVisible();
  await button(page,"商品").click();await button(page,"商品を登録").click();
  const name=page.getByLabel("商品名",{exact:true});await name.fill("未保存データ");
  await name.blur();
  const main=page.locator("body > main"),heading=main.getByRole("heading",{name:"新規商品",exact:true});
  await heading.scrollIntoViewIfNeeded();await page.waitForTimeout(350);
  const h=await heading.boundingBox(),m=await main.boundingBox();if(!h||!m)throw Error("heading missing");
  await swipe(page,main,h.x-m.x+8,h.y-m.y+h.height/2);
  const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});await expect(confirm).toBeVisible();
  await swipe(page,confirm,50,60,120);await expect(confirm).toBeVisible();
  await button(page,"編集を続ける").click();await expect(name).toHaveValue("未保存データ");
});

test("お客さま向けの会計表示をスワイプで戻しても会計しない",async({page})=>{
  await page.goto("/");await button(page,"レジ").click();
  await button(page,"未登録商品を追加").click();
  const entry=page.getByRole("dialog",{name:"未登録商品を追加"});
  await entry.getByLabel("商品名").fill("合成商品");
  await entry.getByLabel("単価（円）").fill("500");
  await entry.getByRole("button",{name:"カートに追加"}).click();
  await button(page,"会計へ進む").click();
  await button(page,"お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer).toContainText("¥500");
  const customerBox=(await customer.boundingBox())!;
  await swipe(page,customer,customerBox.width*.57,160,customerBox.width*.35);await expect(customer).not.toBeVisible();
  await expect(button(page,"会計を完了")).toBeVisible();
  await expect(page.getByRole("region",{name:"お支払い"})).toContainText("¥500");
  await expect(page.getByRole("status").filter({hasText:"会計完了"})).toHaveCount(0);
});

test("本文全域の右スワイプは元のボタンを誤作動せず、短距離・斜め・入力を守る",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  await button(page,"設定").click();
  const main=page.locator("body > main"),backup=button(page,"バックアップ");
  await backup.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
  const box=(await main.boundingBox())!,row=(await backup.boundingBox())!;
  const x=box.width*.58,y=row.y-box.y+row.height/2;
  // Real ordinary button; rejected drags must neither return nor activate it.
  await expect.poll(()=>page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest("button")?.textContent?.trim(),{x:box.x+x,y:box.y+y})).toContain("バックアップ");
  await swipe(page,main,x,y,15);await expect(backup).toBeVisible();
  await swipe(page,main,x,y,-50);await expect(backup).toBeVisible();
  await swipe(page,main,x,y,25,-100);await expect(backup).toBeVisible();
  // A genuine tap following a rejected drag must not be swallowed.
  await backup.tap();await expect(page.getByRole("heading",{name:"バックアップ",exact:true})).toBeVisible();
  await button(page,"戻る").click();await expect(backup).toBeVisible();
  await backup.scrollIntoViewIfNeeded();
  const fresh=(await backup.boundingBox())!;const freshY=fresh.y-box.y+fresh.height/2;
  // Stable actual right-half movement, beginning over an ordinary button.
  // It returns to the previous tab without accidentally opening backup.
  await swipe(page,main,x,freshY,box.width*.35);
  await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
  await expect(page.getByText("全データを保存",{exact:true})).toHaveCount(0);
  await button(page,"商品").click();await button(page,"商品を登録").click();
  const input=page.getByLabel("商品名",{exact:true});
  await input.fill("入力保護");
  await input.scrollIntoViewIfNeeded();
  const ib=(await input.boundingBox())!,m=(await main.boundingBox())!;
  await input.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,4));
  await swipe(page,main,ib.x-m.x+ib.width*.55,ib.y-m.y+ib.height/2,ib.width*.35);
  await expect(input).toHaveValue("入力保護");
  await expect(page.getByRole("dialog",{name:"変更を破棄しますか？"})).toHaveCount(0);
});

/** CDP delivers actual touch events with deterministic event timestamps.
 * Pick a glyph rectangle (not an arbitrary empty card coordinate). */
async function textFlick(page:Page,text:Locator,dx:number,dy:number,milliseconds:number){
  // A preceding snapshot may still own hit-testing even after the target
  // is semantically visible. Use the actual settled glyph, not its snapshot.
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await text.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
  const point=await text.evaluate((node,dx)=>{
    const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    for(let n=walk.nextNode();n;n=walk.nextNode()){
      if(!n.textContent?.trim())continue;
      const range=document.createRange();range.selectNodeContents(n);
      for(const r of range.getClientRects()){
        const y=r.top+r.height/2;
        for(const fraction of [.55,.8,.2]){
          const x=r.left+r.width*fraction;
          if(x>=33&&x+dx>=2&&x+dx<=innerWidth-2&&y>1&&y<innerHeight-1&&node.contains(document.elementFromPoint(x,y)))return {x,y};
        }
      }
    }
    throw Error("no visible glyph swipe point");
  },dx);
  const client=await page.context().newCDPSession(page);
  // Start in the recent past so no synthetic event timestamp is in the future.
  const base=Date.now()/1000-milliseconds/1000-.1;
  for(const [type,fraction] of [["touchStart",0],["touchMove",.25],["touchMove",1],["touchEnd",1]] as const){
    await client.send("Input.dispatchTouchEvent",{type,timestamp:base+milliseconds*fraction/1000,touchPoints:type==="touchEnd"?[]:[{x:point.x+dx*fraction,y:point.y+dy*fraction}]});
  }
  await client.detach();
}
for(const installed of [false,true]){
  test("短い右フリックが実テキスト・リンクから戻り、入力・斜め・タップを守る "+installed,async({page})=>{
    await page.setViewportSize({width:375,height:667});
    if(installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
    await page.goto("/");
    await button(page,"設定").click();await button(page,"アカウント管理").click();
    const title=page.getByRole("heading",{name:"アカウント管理",exact:true});
    const description=page.getByText(/共有店舗は通信切断時に会計のみ一時継続/);
    await expect(title).toBeVisible();await page.waitForTimeout(350);
    await textFlick(page,description,20,0,60);await expect(title).toBeVisible();
    await textFlick(page,description,28,0,400);await expect(title).toBeVisible();
    await textFlick(page,description,30,28,80);await expect(title).toBeVisible();
    await textFlick(page,description,30,2,80);await expect(title).not.toBeVisible();
    await expect(button(page,"アカウント管理")).toBeVisible();
    await button(page,"アカウント管理").click();await expect(title).toBeVisible();await page.waitForTimeout(350);
    await textFlick(page,title,42,2,550);await expect(title).toBeVisible();
    await textFlick(page,description,30,2,80);await expect(title).not.toBeVisible();
    // Link text can be the swipe origin; ordinary link taps still open the manual.
    const link=page.getByRole("link",{name:"操作マニュアル",exact:true});
    await textFlick(page,link,32,0,90);
    await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
    await expect(page.getByRole("dialog",{name:"操作マニュアル"})).toHaveCount(0);
    await button(page,"設定").click();await link.tap();
    await expect(page.getByRole("dialog",{name:"操作マニュアル"})).toBeVisible();
  });
}
test("閉じた商品行の右フリックは戻り、左削除表示と開いた行の右閉じを奪わない",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  await button(page,"商品").click();await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("右フリック商品");
  await page.getByLabel("価格（円）").fill("100");
  await button(page,"保存する").click();
  await expect(page.locator(".product-swipe-row").filter({hasText:"右フリック商品"})).toBeVisible();
  await button(page,"設定").click();await button(page,"商品").click();
  const row=page.locator(".product-swipe-row").filter({hasText:"右フリック商品"});
  const label=row.getByText("右フリック商品",{exact:true});
  await expect(row).toBeVisible();
  await textFlick(page,label,32,0,90);
  await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
  await button(page,"商品").click();await expect(row).toBeVisible();
  await textFlick(page,label,-80,0,150);
  await expect(row).toHaveAttribute("data-open","");
  await textFlick(page,label,60,0,140);
  await expect(row).not.toHaveAttribute("data-open",/.*/);
  await expect(page.getByRole("main",{name:"商品"})).toBeVisible();
  await expect(page.getByRole("dialog",{name:/削除/})).toHaveCount(0);
  await textFlick(page,label,32,0,100);
  await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
});
test("WebKitのテキストノード自体がTouchEvent対象でも戻る",async({page})=>{
  await page.goto("/");await button(page,"設定").click();await button(page,"アカウント管理").click();
  const heading=page.getByRole("heading",{name:"アカウント管理",exact:true});
  await expect(heading).toBeVisible();await page.waitForTimeout(350);
  await heading.evaluate(node=>{
    const text=[...node.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent?.trim());
    if(!text)throw Error("heading has no text node");
    const r=node.getBoundingClientRect(),x=r.left+Math.min(60,r.width*.5),y=r.top+r.height/2;
    const base=performance.now();
    const send=(type:string,dx:number,ms:number)=>{
      const touch=new Touch({target:text,identifier:4,clientX:x+dx,clientY:y});
      const event=new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==="touchend"?[]:[touch],changedTouches:[touch]});
      Object.defineProperty(event,"timeStamp",{value:base+ms});text.dispatchEvent(event);
    };
    send("touchstart",0,0);send("touchmove",12,35);send("touchmove",30,70);send("touchend",30,80);
  });
  await expect(heading).not.toBeVisible();
  await expect(button(page,"アカウント管理")).toBeVisible();
});

test("商品フォームのラベル文字上から短く戻っても未保存入力は既存確認で守る",async({page})=>{
  await page.goto("/");await button(page,"商品").click();await button(page,"商品を登録").click();
  const input=page.getByLabel("商品名",{exact:true});
  await input.fill("保持する未保存入力");await input.blur();
  const label=page.getByText("商品名",{exact:true});
  await expect(label).toBeVisible();await page.waitForTimeout(350);
  await textFlick(page,label,30,1,90);
  const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});
  await expect(confirm).toBeVisible();
  await button(page,"編集を続ける").click();
  await expect(input).toHaveValue("保持する未保存入力");
});

for(const mode of [{w:320,h:568,installed:false},{w:375,h:667,installed:true}]){
  test("入力欄からの明確な右フリックと戻りの描画 "+mode.w,async({page})=>{
    await page.setViewportSize({width:mode.w,height:mode.h});
    if(mode.installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
    await page.goto("/");
    await button(page,"商品").click();await button(page,"商品を登録").click();
    const name=page.getByLabel("商品名",{exact:true});
    await expect(name).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
    let x=0,y=0,dx=0;
    async function measureInput(){
      await name.scrollIntoViewIfNeeded();
      await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
      await expect.poll(async()=>{
        const point=await name.evaluate(el=>{
          const r=el.getBoundingClientRect(),x=r.left+r.width*.48,y=r.top+r.height/2;
          return el.contains(document.elementFromPoint(x,y))?{x,y,dx:Math.min(90,r.width*.4)}:null;
        });
        if(point){({x,y,dx}=point);return true;}
        return false;
      },{message:"the real input must receive the touch after the modal closes",timeout:8000}).toBe(true);
    }
    await measureInput();
    const c=await page.context().newCDPSession(page);
    let base=0;
    const send=(type:"touchStart"|"touchMove"|"touchEnd",offset=0,dy=0)=>{if(type==="touchStart")base=Date.now()/1000-.2;return c.send("Input.dispatchTouchEvent",{type,timestamp:base+(type==="touchStart"?0:type==="touchMove"?.08:.09),touchPoints:type==="touchEnd"?[]:[{x:x+offset,y:y+dy}]});};
    const flick=async(dx:number,dy=0)=>{await send("touchStart");await send("touchMove",dx,dy);await send("touchEnd");};
    await flick(15);await expect(name).toBeVisible();
    await flick(20,45);await expect(name).toBeVisible();
    // Focused field, IME owns its composition. Actual text selection also
    // remains native and never initiates a Back.
    await name.fill("未保存");
    await name.evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
    await flick(dx);await expect(name).toHaveValue("未保存");
    await name.evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})));
    await name.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,3));
    await flick(dx);await expect(name).toHaveValue("未保存");
    await name.evaluate(el=>(el as HTMLInputElement).setSelectionRange(3,3));
    await flick(dx);
    const confirm=page.getByRole("dialog",{name:"変更を破棄しますか？"});await expect(confirm).toBeVisible();
    await button(page,"編集を続ける").click();await expect(confirm).toHaveCount(0);
    await expect(name).toHaveValue("未保存");
    await name.click();await expect(name).toBeFocused();
    await name.fill("");await expect(name).toHaveValue("");await name.blur();
    await measureInput();
    // Record task-by-task paint positions. The old surface must not snap
    // back to origin between the drawn gesture and the ready list.
    await send("touchStart");await send("touchMove",dx);
    await expect.poll(()=>page.locator("[data-back-live]").count()).toBe(1);
    await expect.poll(()=>page.locator("[data-back-live]").evaluate(el=>el.getBoundingClientRect().x)).toBeGreaterThan(30);
    await page.evaluate(()=>{
      const outgoing=document.querySelector<HTMLElement>("[data-back-live]")!;
      const initial=outgoing.getBoundingClientRect().x;
      const samples:{old:number|null;slide:boolean;destination:boolean}[]=[];
      const sample=()=>{
        samples.push({old:outgoing.isConnected&&outgoing.getClientRects().length?outgoing.getBoundingClientRect().x:null,
          slide:document.documentElement.hasAttribute("data-pos-detail-slide"),
          destination:!!document.querySelector(".product-list-layout:not([hidden])")});
        if(samples.length<40)requestAnimationFrame(sample);
      };
      (window as Window&{backPaint?:unknown}).backPaint={samples,initial};requestAnimationFrame(sample);
    });
    await send("touchEnd");await c.detach();
    await expect(button(page,"商品を登録")).toBeVisible();
    await page.waitForTimeout(700);
    const paint=await page.evaluate(()=>(window as Window&{backPaint?:{samples:{old:number|null;slide:boolean;destination:boolean}[];initial:number}}).backPaint!);
    expect(paint.samples.length).toBeGreaterThan(5);
    expect(paint.samples.some(s=>s.destination)).toBeTruthy();
    expect(paint.samples.every(s=>!s.slide&&(s.old===null||s.old>=paint.initial-1))).toBeTruthy();
  });
}


for(const width of [320,375])test("戻り背面だけ薄暗く1枚、離指・履歴待ち・キャンセルで重複や再暗転なし "+width,async({page})=>{
  await page.setViewportSize({width,height:width===320?568:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");await button(page,"設定").click();
  const background=decodePNG(await page.screenshot({scale:"css"}));
  const luminance=(png:ReturnType<typeof decodePNG>,x:number,y:number)=>{
    let sum=0;for(let dy=0;dy<5;dy++)for(let dx=0;dx<5;dx++){
      const i=((y+dy)*png.width+x+dx)*4;
      sum+=(png.data[i]+png.data[i+1]+png.data[i+2])/3;
    }return sum/25;
  };
  await button(page,"AIチャット").click();
  const chat=page.getByRole("dialog",{name:"AIチャット"});await expect(chat).toBeVisible();
  await expect.poll(()=>chat.evaluate(el=>el.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
  const foreground=decodePNG(await page.screenshot({scale:"css"}));
  const client=await page.context().newCDPSession(page);
  const down=async(surface:Locator,y:number)=>{
    const r=(await surface.boundingBox())!;
    const x=r.x+Math.max(35,r.width*.18),sy=r.y+y;
    await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y:sy}]});return {x,sy};
  };
  const move=async(point:{x:number;sy:number},dx:number)=>{
    await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:point.x+dx,y:point.sy}]});
    await expect.poll(()=>page.locator("[data-back-live]").count()).toBe(1);
    await expect.poll(()=>page.locator("[data-back-live]").evaluate(el=>el.getBoundingClientRect().x)).toBeGreaterThan(dx-2);
  };
  const point=await down(chat,185);
  await move(point,50);
  const small=decodePNG(await page.screenshot({scale:"css"}));
  await move(point,110);
  const large=decodePNG(await page.screenshot({scale:"css"}));
  const normal=luminance(background,5,210),dim1=luminance(small,5,210),dim2=luminance(large,5,210);
  expect(dim1/normal).toBeGreaterThan(.84);expect(dim1/normal).toBeLessThan(.96);
  expect(dim2).toBeGreaterThan(dim1+1);expect(dim2).toBeLessThan(normal+1);
  expect(Math.abs(luminance(large,118,210)-luminance(foreground,8,210))).toBeLessThan(3);
  // Real revealed settings page exists only once; foreground and chrome
  // are not recreated as a second translated screenshot.
  await expect(page.locator("body > main")).toHaveCount(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await expect(page.locator("dialog[data-back-live]")).toHaveCount(1);
  const alpha=(s:string)=>Number(s.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/)?.[1]??(s==="transparent"?0:1));
  await move(point,width*.47);
  await chat.evaluate(node=>{
    const dialog=node as HTMLDialogElement;
    const initial=dialog.getBoundingClientRect().x;
    const samples:{open:boolean;x:number;backdrop:string}[]=[];
    (window as Window&{dialogPaint?:unknown}).dialogPaint={samples,initial};
    function sample(){
      samples.push({open:dialog.open,x:dialog.getBoundingClientRect().x,backdrop:getComputedStyle(dialog,"::backdrop").backgroundColor});
      if(samples.length<40)requestAnimationFrame(sample);
    }requestAnimationFrame(sample);
  });
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect(chat).not.toBeVisible();await page.waitForTimeout(650);
  const dialogPaint=await page.evaluate(()=>(window as Window&{dialogPaint?:{samples:{open:boolean;x:number;backdrop:string}[];initial:number}}).dialogPaint!);
  expect(dialogPaint.samples.some(s=>!s.open)).toBeTruthy();
  const open=dialogPaint.samples.filter(s=>s.open);
  expect(open.every(s=>s.x>=dialogPaint.initial-1&&alpha(s.backdrop)<=.14+0.001)).toBeTruthy();
  expect(open.every((s,i)=>i===0||alpha(s.backdrop)<=alpha(open[i-1].backdrop)+.005)).toBeTruthy();
  const restored=decodePNG(await page.screenshot({scale:"css"}));
  expect(Math.abs(luminance(restored,5,210)-normal)).toBeLessThan(2);

  await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
  const manual=page.getByRole("dialog",{name:"操作マニュアル"});
  await expect(manual).toBeVisible();
  await expect.poll(()=>manual.evaluate(el=>el.getAnimations().every(a=>a.playState!=="running"))).toBe(true);
  // Cancel a short drag and verify no remnant/backdrop darkening.
  await move(await down(manual,185),20);
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect(manual).toBeVisible();await expect(manual).not.toHaveAttribute("data-back-live",/.*/);
  // Simulate queued same-document history traversal, retaining the actual
  // manual surface until the layout effect starts the single exit.
  await page.evaluate(()=>{const back=history.back.bind(history);history.back=()=>{setTimeout(back,120);};});
  await move(await down(manual,185),width*.47);
  await manual.evaluate(node=>{
    const dialog=node as HTMLDialogElement,initial=dialog.getBoundingClientRect().x;
    const samples:{open:boolean;x:number;slide:boolean;live:number}[]=[];
    (window as Window&{manualPaint?:unknown}).manualPaint={samples,initial};
    function sample(){
      samples.push({open:dialog.open,x:dialog.getBoundingClientRect().x,slide:document.documentElement.hasAttribute("data-pos-detail-slide"),
        live:document.querySelectorAll("body > main").length});
      if(samples.length<40)requestAnimationFrame(sample);
    }requestAnimationFrame(sample);
  });
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await client.detach();
  await expect(manual).not.toBeVisible();await page.waitForTimeout(650);
  const manualPaint=await page.evaluate(()=>(window as Window&{manualPaint?:{samples:{open:boolean;x:number;slide:boolean;live:number}[];initial:number}}).manualPaint!);
  expect(manualPaint.samples.filter(s=>s.open).length).toBeGreaterThan(1);
  expect(manualPaint.samples.some(s=>!s.open)).toBeTruthy();
  expect(manualPaint.samples.every(s=>!s.slide&&s.live===1&&(!s.open||s.x>=manualPaint.initial-1))).toBeTruthy();
});

for(const installed of [false,true])test("商品編集の前面が追従し5タブ固定・30%低速取消・高速確定 "+installed,async({page})=>{
  await page.setViewportSize({width:installed?375:320,height:installed?667:568});
  if(installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");await button(page,"商品").click();await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("全画面移動の合成商品");
  await page.getByLabel("価格（円）").fill("220");
  await button(page,"保存する").click();
  const row=page.getByText("全画面移動の合成商品",{exact:true});await expect(row).toBeVisible();await row.click();
  const title=page.getByRole("heading",{name:"商品を編集"});
  await expect(title).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const parts=[page.locator("body > main > .shop-bar"),page.locator("body > nav"),button(page,"保存する"),title];
  if(!installed)parts.push(page.locator("body > header"));
  const initial=await Promise.all(parts.map(p=>p.boundingBox()));expect(initial.every(Boolean)).toBeTruthy();
  const h=initial[3]!,x=h.x+Math.max(40,h.width*.35),y=h.y+h.height/2;
  const client=await page.context().newCDPSession(page);
  let base=Date.now()/1000-.8;
  const send=(type:"touchStart"|"touchMove"|"touchEnd",dx:number,t:number)=>client.send("Input.dispatchTouchEvent",{type,timestamp:base+t,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
  const distance=Math.round(initial[1]!.width*.30);
  await send("touchStart",0,0);
  for(const [dx,t] of [[40,.2],[distance,.55]]){
    await send("touchMove",dx,t);
    for(let i=0;i<parts.length;i++){
      await expect.poll(async()=>Math.abs((await parts[i].boundingBox())!.x-initial[i]!.x-(i===1?0:dx))).toBeLessThanOrEqual(2);
      const box=(await parts[i].boundingBox())!;
      expect(Math.abs(box.y-initial[i]!.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width-initial[i]!.width)).toBeLessThanOrEqual(1);
    }
  }
  const rear=page.locator("[data-back-chrome-render]");
  await expect(rear).toHaveAttribute("aria-hidden","true");await expect(rear).toHaveAttribute("inert","");
  await expect(rear.locator(":scope > nav")).toHaveCount(0);
  await expect(rear.locator(":scope > .shop-bar")).toHaveCount(1);
  await expect(rear.locator(":scope > header")).toHaveCount(installed?0:1);
  await expect(rear.locator("dialog,input,textarea,select")).toHaveCount(0);
  await expect(page.locator(".product-list-layout")).toHaveCount(1);
  await expect(page.locator("body > main")).toHaveCount(1);
  await expect(page.locator("body > nav")).toHaveCount(1);
  const moved=(await title.boundingBox())!;
  expect(await title.evaluate((node,p)=>node.contains(document.elementFromPoint(p.x,p.y)),{x:moved.x+8,y:moved.y+moved.height/2})).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("data-pos-back-live","");
  await expect.poll(()=>page.locator("html").evaluate(el=>getComputedStyle(el).scrollbarColor)).toBe("rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)");
  await page.screenshot({path:test.info().outputPath("back-30-percent-fixed-nav.png"),scale:"css"});
  const sample=await page.evaluateHandle(()=>{
    const title=document.querySelector("form h2")??document.querySelector("[data-back-live]")!;
    const nav=document.querySelector("body > nav")!;
    const frames:{x:number;navX:number;navY:number;navWidth:number;live:boolean}[]=[];
    let stop=false;
    function frame(){frames.push({x:title.getBoundingClientRect().x,navX:nav.getBoundingClientRect().x,navY:nav.getBoundingClientRect().y,navWidth:nav.getBoundingClientRect().width,live:document.documentElement.hasAttribute("data-pos-back-live")});if(!stop&&frames.length<45)requestAnimationFrame(frame);}
    frame();return {frames,stop:()=>{stop=true}};
  });
  await send("touchEnd",distance,.56);
  await expect(title).toBeVisible();await expect(rear).toHaveCount(0);
  const frames=await sample.evaluate(value=>{value.stop();return value.frames;});await sample.dispose();
  expect(frames.some(f=>f.live&&f.x<frames[0].x-2&&f.x>frames.at(-1)!.x+2)).toBeTruthy();
  expect(frames.every(f=>Math.abs(f.navX-initial[1]!.x)<1&&Math.abs(f.navY-initial[1]!.y)<1&&Math.abs(f.navWidth-initial[1]!.width)<1)).toBeTruthy();
  for(let i=0;i<parts.length;i++)await expect.poll(async()=>Math.abs((await parts[i].boundingBox())!.x-initial[i]!.x)).toBeLessThanOrEqual(1);
  base=Date.now()/1000-.15;
  await send("touchStart",0,0);await send("touchMove",30,.06);await send("touchEnd",30,.07);
  await expect(row).toBeVisible();
  await expect(page.locator("[data-back-chrome-render],[data-back-rear-paper],[data-back-front-paper]")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await client.detach();
});

for(const mode of [{name:"iPhone Web",installed:false,pad:false},{name:"iPhone PWA",installed:true,pad:false},{name:"iPad desktop UA",installed:true,pad:true}]){
  test("実Apple物理左端だけOS優先 "+mode.name,async({page})=>{
    await page.setViewportSize({width:375,height:667});
    await page.addInitScript(mode=>{
      Object.defineProperty(navigator,"userAgent",{value:mode.pad?
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1"});
      Object.defineProperty(navigator,"platform",{value:mode.pad?"MacIntel":"iPhone"});
      Object.defineProperty(navigator,"maxTouchPoints",{value:5});
      if(mode.installed)Object.defineProperty(navigator,"standalone",{value:true});
    },mode);
    await page.goto("/");await button(page,"設定").click();await button(page,"アカウント管理").click();
    const title=page.getByRole("heading",{name:"アカウント管理",exact:true});
    await expect(title).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
    const main=page.locator("body > main");
    await swipe(page,main,5,120,100);
    await expect(title).toBeVisible();await expect(page.locator("[data-back-live]")).toHaveCount(0);
    await swipe(page,main,40,120,100);
    await expect(title).not.toBeVisible();await expect(button(page,"アカウント管理")).toBeVisible();
  });
}
