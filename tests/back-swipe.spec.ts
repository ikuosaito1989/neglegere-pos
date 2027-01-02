import {test,expect,type Page,type Locator} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);
  await page.route("https://neglegere.com/api/pos/help",r=>r.fulfill({status:401,json:{},headers:{"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"}}));
});
const button=(p:Page,n:string)=>p.getByRole("button",{name:n,exact:true});
async function swipe(p:Page,surface:Locator,start=50,y=120,dx=190,dy=0){
  const box=await surface.boundingBox();if(!box)throw Error("missing swipe surface");
  const x=box.x+start,sy=box.y+y;
  const client=await p.context().newCDPSession(p);
  const send=(type:"touchStart"|"touchMove"|"touchEnd",offset:number,d:number)=>client.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+offset,y:sy+d}]});
  await send("touchStart",0,0);await send("touchMove",dx*.2,dy*.2);await send("touchMove",dx,dy);await send("touchEnd",0,0);await client.detach();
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
    if(!mode.installed){await swipe(page,chat,5,190);await expect(chat).toBeVisible();}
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
      const heading=paper.locator(".guide-paper h2").first();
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
  await swipe(page,paper,qbox.x-rbox.x+qbox.width*.55,qbox.y-rbox.y+qbox.height/2,qbox.width*.35);
  await expect(search).toBeVisible();await expect(q).toHaveValue("CSV");
  await swipe(page,search,42,120,180);await expect(search).toHaveCount(0);await expect(q).toHaveValue("CSV");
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
    await textFlick(page,title,42,2,550);await expect(title).not.toBeVisible();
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
