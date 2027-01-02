import {selectRegisterPickerProduct} from "./support/register-picker";
import { test, expect } from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
// WebKit sends requests from a controlling service worker outside page.route.
test.use({ serviceWorkers: "block" });
const cors = (origin: string) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
});
// The server returns an allowlisted model intent. The fixture never sees
// store records; question text is the only new input to analysis ask.
function mockPlan(question:string){
  const empty={action:"clarify",metric:"none",group:"none",period:"none",days:0,start:"",end:"",from:0,to:24,product:"",payment:"all",order:"natural",limit:5,stockLimit:-1,comparison:"none",includeEmpty:false,confirm:false};
  if(question==="今日の売上は？")return {...empty,action:"aggregate",metric:"net-sales",group:"total",period:"today"};
  if(question==="昨日の昼頃何を返品したっけ？")return {...empty,action:"refund-details",period:"yesterday",from:11,to:14};
  if(question==="じゃあ夕方は？")return {...empty,action:"refund-details",period:"yesterday",from:16,to:19};
  if(question==="今月の売れ筋")return {...empty,action:"aggregate",metric:"net-units",group:"product",period:"this-month",order:"highest"};
  if(question==="今日の返品しらべて")return {...empty,action:"refund-details",period:"today"};
  if(question==="コーヒーの在庫は？")return {...empty,action:"inventory",metric:"stock",group:"product",product:"コーヒー"};
  if(question==="ここ1週間で一番売り上げた日は？"||question==="7日間で一番稼げた日って？")return {...empty,action:"aggregate",metric:"net-sales",group:"day",period:"rolling",days:7,order:"highest",limit:1};
  if(question==="一番良かった日は？")return {...empty,action:"aggregate",metric:"net-sales",group:"day",period:"rolling",days:7,order:"highest",limit:1,confirm:true};
  if(question==="さっきの会計を確認したい")return {...empty,action:"latest"};
  return empty;
}

test("設定からAIチャットを開き、文字数・根拠・上限と戻るを確認", async ({
  page,
  context,
}) => {
  let count = 0;
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const headers = cors(new URL(page.url()).origin);
    const body = route.request().postDataJSON();
    if (body.check) {
      expect(route.request().headers()["x-pos-store"]).toBeUndefined();
      return route.fulfill({ headers, json: { limit:10, remaining:10-count } });
    }
    count++;
    expect(body.version).toMatch(/^[a-f0-9]{64}$/);
    expect(body.mode).toBe("query-v3");
    expect(body.analysisNonce).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(body).sort()).toEqual(
      count === 1
        ? ["analysisNonce","id","mode","question","version"]
        : ["analysisNonce","context","history","id","mode","question","version"],
    );
    if (count > 1) {
      expect(body.context).toBe("return");
      expect(body.history).toEqual(["返品の方法は？"]);
    }
    await route.fulfill(
      count === 1
        ? { headers, json: { answer: "合成回答", article: "return" } }
        : { headers, status: 429, json: { error: "本日の10問に達しました" } },
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("button", { name: "お問い合わせ・運営", exact: true }).click();
  await expect(page.getByRole("link", {name:"利用規約"})).toHaveAttribute("href", "https://neglegere.com/terms#pos");
  await expect(page.getByRole("link", {name:"プライバシーポリシー"})).toHaveAttribute("href", "https://neglegere.com/privacy#pos");
  await page.getByRole("button", { name: "戻る", exact: true }).click();
  await page.getByRole("link", { name: /AIチャット/ }).click();
  const input = page.getByRole("textbox", { name: "質問" }),
    submit = page.getByRole("button", { name: "送信" });
  await expect(page.getByRole("link", {name:"送信内容の詳細"})).toHaveAttribute("href", "https://neglegere.com/privacy#pos");
  await expect(page.getByText("本日残り10問 / 10問")).toBeVisible();
  await input.fill("   ");
  await expect(submit).toBeDisabled();
  await input.fill("🧾".repeat(100));
  await expect(submit).toBeEnabled();
  await input.fill("🧾".repeat(101));
  await expect(submit).toBeDisabled();
  await page.getByText("返品の方法は？").click();
  await submit.click();
  await expect(page.getByText(/関連するマニュアル/)).toHaveAttribute(
    "href",
    "/manual#article=return",
  );
  await expect(page.getByText("本日残り9問 / 10問")).toBeVisible();
  await input.fill("返品");
  await page.getByRole("button",{name:"送信"}).click();
  await expect(page.getByRole("log").getByRole("alert")).toContainText("10問");
  await context.setOffline(true);
  await expect(page.getByText(/オフラインです/)).toBeVisible();
  await context.setOffline(false);
  await page.getByLabel("「ぽす」へ戻る").click();
  await expect(page.getByRole("heading", { name: "サポート・情報", exact: true })).toBeVisible();
});
test("未ログインからもマニュアルへ移動できる", async ({ page }) => {
  await page.route("https://neglegere.com/api/pos/help", (route) =>
    route.fulfill({
      headers: cors(new URL(page.url()).origin),
      status: 401,
      json: {},
    }),
  );
  await page.goto("/help");
  await expect(page.getByText(/Google でログイン/)).toBeVisible();
  await page.getByRole("link", { name: "操作マニュアル" }).click();
  await expect(
    page.getByRole("heading", { name: "操作マニュアル", exact: true }),
  ).toBeVisible();
});

test("送信直後に入力欄を空にし、回答待ちを3点で表示する", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const headers = cors(new URL(page.url()).origin);
    const body = route.request().postDataJSON();
    if (body.check) return route.fulfill({ headers, json: {} });
    count++;
    if (count === 1) {
      await gate;
      await route.fulfill({
        headers,
        json: { answer: "最初の回答", article: "return" },
      });
    } else {
      expect(body.context).toBe("return");
      expect(body.history).toEqual(["返品方法"]);
      await route.fulfill({
        headers,
        status: 429,
        json: { error: "本日の10問に達しました" },
      });
    }
  });
  await page.goto("/help");
  const input = page.getByRole("textbox", { name: "質問" });
  await input.fill("返品方法");
  await page.getByRole("button", { name: "送信" }).click();
  const typing = page.getByRole("status", { name: "AIが回答を入力中" });
  await expect(input).toHaveValue("");
  await expect(page.locator(".mine")).toHaveText("返品方法");
  await expect(typing).toBeVisible();
  await expect(typing.locator("span")).toHaveCount(3);
  await input.fill("次の質問");
  await expect(page.getByRole("button", { name: "送信" })).toBeDisabled();
  await page.evaluate(() => {
    const observer=new MutationObserver(records=>{
      for(const record of records){
        const node=record.target;
        if(node instanceof HTMLElement&&node.matches(".reply-enter")&&node.getAnimations().some(a=>{
          const effect=a.effect as KeyframeEffect;
          return effect.getComputedTiming().duration===200&&effect.getKeyframes().some(frame=>Number(frame.opacity)===.35);
        }))node.dataset.popped="true";
      }
    });observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:["class"]});
  });
  release();
  await expect(page.locator(".reply[data-popped]")).toContainText("最初の回答");
  await expect(page.locator(".reply-enter")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新規", exact: true })).toHaveCount(0);
  await expect(page.getByText("最初の回答")).toBeVisible();
  await expect(typing).toHaveCount(0);
  await expect(input).toHaveValue("次の質問");
  await page.getByRole("button",{name:"送信"}).click();
  await expect(page.getByRole("log").getByRole("alert")).toContainText("10問");
  await expect(input).toHaveValue("");
  await expect(page.locator(".mine")).toHaveCount(2);
  await expect(page.locator(".mine").last()).toHaveText("次の質問");
  await expect(typing).toHaveCount(0);
  await page.getByRole("button", { name: "質問を入力欄に戻す" }).click();
  await expect(input).toHaveValue("次の質問");
});

test("全タブのAIチャットは同じ画面内で開閉し、商品入力と会話を保持する", async ({ page }) => {
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ headers: cors(new URL(page.url()).origin), json: body.check ? {} : { answer: "値札の作成方法です。", article: "labels" } });
  });
  await page.goto("/");
  for (const tab of ["商品", "バーコード", "レジ", "売上", "設定"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    const launcher = page.getByRole("button", { name: "AIチャット", exact: true });
    await expect(launcher).toBeVisible();
    await launcher.click();
    const modal = page.getByRole("dialog", { name: "AIチャット" });
    await expect(modal).toBeVisible();
    await expect(modal.getByRole("textbox", {name:"質問"})).toBeVisible();
    await modal.getByLabel("「ぽす」へ戻る").click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByRole("button", {name:tab,exact:true})).toHaveAttribute("aria-current","true");
    await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.posAiHelp))).toBe(false);
  }
  await page.getByRole("button", {name:"商品",exact:true}).click();
  await page.getByRole("button", {name:"商品を登録",exact:true}).click();
  const name = page.getByLabel("商品名", {exact:true});
  await name.fill("未保存の商品");
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  const modal = page.getByRole("dialog",{name:"AIチャット"});
  const input = modal.getByRole("textbox",{name:"質問"});
  await page.emulateMedia({ reducedMotion: "reduce" });
  await input.fill("値札はどうする？");
  await modal.getByRole("button",{name:"送信"}).click();
  await expect(modal.getByText("値札の作成方法です。")).toBeVisible();
  await expect(modal.locator(".reply-enter")).toHaveCount(0);
  await expect(modal.getByRole("link",{name:/関連するマニュアル/})).toHaveAttribute("target","_blank");
  await page.goBack();
  await expect(modal).not.toBeVisible();
  await expect(name).toHaveValue("未保存の商品");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  await expect(modal.locator(".reply-enter")).toHaveCount(0);
  await expect(modal.getByText("値札の作成方法です。")).toBeVisible();
  await modal.getByLabel("「ぽす」へ戻る").click();
  await expect(name).toHaveValue("未保存の商品");
});

test("狭い画面とPWAの長い店舗名でもAIチャットは常時表示される", async ({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"standalone",{value:true});
    localStorage.setItem("neglegere-pos:shop:default",JSON.stringify({id:"default",name:"とても長い名前の店舗で表示を確認しています"}));
  });
  await page.setViewportSize({width:320,height:640});
  await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({headers:cors(new URL(page.url()).origin),status:401,json:{}}));
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  const launcher = page.getByRole("button",{name:"AIチャット",exact:true});
  await expect(launcher).toBeVisible();
  const pane = page.locator("body > main");
  await pane.evaluate(el=>{el.scrollTop=el.scrollHeight});
  const priorScroll = await pane.evaluate(el=>el.scrollTop);
  await expect(launcher).toBeInViewport();
  await launcher.click();
  await expect(page.getByText(/Google でログイン/)).toBeVisible();
  await expect(page.getByRole("dialog",{name:"AIチャット"}).locator("header")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  await page.getByLabel("「ぽす」へ戻る").click();
  await expect(launcher).toBeInViewport();
  await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBe(priorScroll);
});


test("支払い画面の入力と会計カートをAIチャットから戻っても維持", async ({page})=>{
  await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({headers:cors(new URL(page.url()).origin),status:401,json:{}}));
  await page.goto("/");
  const button = (name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("ヘルプ試験商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"ヘルプ試験商品");
  await button("会計へ進む").click();
  await page.getByLabel("お預かり").fill("500");
  await button("AIチャット").click();
  await expect(page.getByRole("dialog",{name:"AIチャット"})).toBeVisible();
  await page.getByLabel("「ぽす」へ戻る").click();
  await expect(page.getByLabel("お預かり")).toHaveValue("500");
  await expect(page.getByText("¥150",{exact:true})).toBeVisible();
  await button("戻る").click();
  await expect(page.getByRole("region",{name:"カート"}).getByText("ヘルプ試験商品",{exact:true})).toBeVisible();
});

for (const role of ["owner","staff","cashier"]) test(role+" 店舗分析は質問だけで意図判定し、集計値を送らず、権限変更後の応答を破棄する",async({page})=>{
  const store={id:"eee00000-0000-4000-8000-000000000001",role,name:"合成店舗"};
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","a".repeat(64));
  },store.id);
  await page.route("https://neglegere.com/api/pos",route=>{
    const {action}=route.request().postDataJSON();
    return route.fulfill({headers:{"access-control-allow-origin":"*"},json:action==="account"
      ?{owner:role==="owner",stores:[store],members:[],invitations:[]}
      :{role:store.role,version:1,data:{products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}}});
  });
  let count=0,checks=0;
  await page.route("https://neglegere.com/api/pos/help",route=>{
    const headers=cors(new URL(page.url()).origin);
    const body=route.request().postDataJSON();
    if(body.check || (body.question && !body.insight)){
      expect(route.request().headers()["x-pos-store"]).toBe(store.id);
      expect(route.request().headers()["x-pos-session"]).toBe("a".repeat(64));
    }
    if(body.check)return route.fulfill({headers,json:{limit:30,remaining:27-count}});
    if(body.question){
      expect(body.mode).toBe("query-v3");
      expect(Object.keys(body).every(k=>["id","mode","analysisNonce","version","context","question","history"].includes(k))).toBeTruthy();
      expect((body.history??[]).every((q:unknown)=>typeof q==="string")).toBeTruthy();
      if(body.question==="返品の方法は？")return route.fulfill({headers,json:{answer:"返品の操作案内",article:"return"}});
      if(body.question==="他店の在庫を教えて")return route.fulfill({headers,json:{answer:"店舗の集計は、今開いている店舗だけ確認できます。"}});
      count++;
      return route.fulfill({headers,json:{analysis:role==="cashier"?{unavailable:true}:{role,version:1,scope:"a".repeat(64),plan:mockPlan(body.question)}}});
    }
    checks++;expect(body.store).toBe(store.id);
    expect(body.insight).toBe("check");
    expect(body.question).toBeUndefined();
    return route.fulfill({headers,json:{role,version:1,scope:(count===4?"b":"a").repeat(64)}});

  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"アカウント管理",exact:true}).click();
  if(role==="owner"){
    await page.getByText("アカウントの退会",{exact:true}).click();
    await expect(page.getByRole("link",{name:"退会手続きへ"})).toHaveAttribute("href","https://neglegere.com/me/settings");
    await expect(page.getByText(/所有するすべての共有店舗を廃止/)).toBeVisible();
    await expect(page.getByText(/スタッフ本人だけが閲覧できる/)).toBeVisible();
  } else {
    await expect(page.getByText("アカウントの退会",{exact:true})).toHaveCount(0);
  }
  await page.getByRole("button",{name:"戻る",exact:true}).click();
  await page.getByRole("link",{name:/AIチャット/}).click();
  const input=page.getByRole("textbox",{name:"質問"});
  const ask=async(q:string)=>{
    await input.fill(q);
    await page.getByRole("button",{name:"送信"}).click();
  };
  await expect(page.getByText("本日残り27問 / 30問")).toBeVisible();
  await expect(page.getByRole("button",{name:/店舗分析/})).toHaveCount(0);
  await ask("返品の方法は？");
  await expect(page.getByText("返品の操作案内")).toBeVisible();
  await ask("今日の売上は？");
  if(role==="cashier"){
    await expect(page.getByText(/使える機能を確認して/)).toBeVisible();
    expect(checks).toBe(0);return;
  }
  await expect(page.getByText(/純売上.*0円/)).toBeVisible();
  await ask("返品の方法は？");
  await expect(page.getByText("返品の操作案内")).toHaveCount(2);
  await ask("昨日の昼頃何を返品したっけ？");
  await expect(page.getByText(/昨日 11時〜14時未満.*返品は見つかりません/)).toBeVisible();
  await ask("じゃあ夕方は？");
  await expect(page.getByText(/昨日 16時〜19時未満.*返品は見つかりません/)).toBeVisible();
  await ask("返品の方法は？");
  await expect(page.getByText("返品の操作案内")).toHaveCount(3);
  await ask("他店の在庫を教えて");
  await expect(page.getByText(/店舗の集計は/)).toBeVisible();
  await ask("今月の売れ筋");
  await expect(page.getByText(/使える機能を確認して/)).toBeVisible();
  await expect(page.getByText(/純売上/)).toHaveCount(0);
});

test("回答から指定した返品・商品・直近会計を開いて戻り、店舗版が変わったリンクは拒否する",async({page})=>{
  test.setTimeout(60000);
  const store={id:"eee00000-0000-4000-8000-000000000001",role:"owner",name:"合成店舗"};
  const now=Date.now();
  const stamp={createdAt:now,updatedAt:now};
  const product={...stamp,id:"P0000000000000001",name:"コーヒー",price:500,stock:12,taxRate:10,category:"飲料"};
  const item={...stamp,id:"line1",saleId:"s1",productId:product.id,name:product.name,price:500,quantity:5,tracked:true,net:2500,taxRate:10};
  const refunds=[1,2].map(n=>({id:"refund"+n,createdAt:now,restock:false,lines:[{itemId:item.id,quantity:n,net:500*n}]}));
  const sale={...stamp,id:"s1",total:2500,discount:0,paid:2500,method:"現金",void:false,refunds};
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","a".repeat(64));
  },store.id);
  await page.route("https://neglegere.com/api/pos",route=>route.fulfill({
    headers:{"access-control-allow-origin":"*"},json:route.request().postDataJSON().action==="account"
    ?{owner:true,stores:[store],members:[],invitations:[]}
    :{role:store.role,version:1,data:{products:[product],sales:[sale],saleItems:[item],categories:[],productImages:[],paymentQrs:[]}}}));
  let version=1,asks=0;
  const saved=new Map<string,{id:string;q:string;private:boolean}>();
  let revision=0;
  await page.route("https://neglegere.com/api/pos/help",route=>{
    const body=route.request().postDataJSON();
    const reply=(json:unknown)=>route.fulfill({headers:cors(new URL(page.url()).origin),json});
    const scope="f".repeat(64);
    if(body.check)return reply({viewer:"a".repeat(64)});
    if(body.thread){
      const meta={id:body.id,title:"返品",updated:new Date().toISOString(),revision};
      if(body.thread==="list")return reply({threads:[],more:false,locked:false});
      if(body.thread==="open")return reply({...meta,scope,messages:[...saved.values()]});
      expect(body.thread).toBe("save");
      expect(body.message.private).toBe(true);
      expect(body.message.links?.[0]?.scope).toBeUndefined();
      expect(body.revision).toBe(revision);
      saved.set(body.message.id,body.message);
      return reply({...meta,revision:++revision});
    }
    expect(JSON.stringify(body)).not.toMatch(/refund2|P0000000000000001|line1/);
    if(body.question){
      asks++;
      expect(body.mode).toBe("query-v3");
      expect(Object.keys(body).every(k=>["id","mode","analysisNonce","version","context","question","history"].includes(k))).toBeTruthy();
      expect((body.history??[]).every((q:unknown)=>typeof q==="string")).toBeTruthy();
      if(body.question==="一番高い売り上げ教えて")return reply({analysis:{role:store.role,scope,version,query:{from:"sales",select:[{field:"date",aggregate:"none"},{field:"net_amount",aggregate:"sum"}],where:[],groupBy:["date"],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:true}}});
      return reply({analysis:{role:store.role,scope,version,plan:mockPlan(body.question)}});
    }
    expect(body.insight).toBe("check");
    expect(body.question).toBeUndefined();
    return reply({role:store.role,scope,version});

  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  async function ask(q:string){
    await page.getByRole("textbox",{name:"質問"}).fill(q);
    await page.getByRole("button",{name:"送信"}).click();
  }
  await ask("今日の返品しらべて");
  const buttons=page.getByRole("button",{name:/返品明細を見る/});
  await expect(buttons).toHaveCount(2);
  await expect(page.getByRole("button",{name:"チャット履歴"})).toBeEnabled();
  await page.getByLabel("「ぽす」へ戻る").click();
  await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.posAiHelp))).toBe(false);
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  await expect(buttons).toHaveCount(2);
  await buttons.filter({hasText:"1,000円"}).click();
  const detail=page.getByRole("dialog",{name:"返品明細",exact:true});
  await expect(detail.locator("[data-focused-refund]")).toContainText("コーヒー × 2");
  await expect(detail.getByText("コーヒー × 1",{exact:true})).toHaveCount(0);
  await expect(detail.getByText("返品を取り消す")).toHaveCount(0);
  await page.goBack();
  await expect(buttons.first()).toBeVisible();
  await ask("コーヒーの在庫は？");
  const productLink=page.getByRole("button",{name:/商品詳細を見る/});
  await productLink.click();
  const productDetail=page.getByRole("dialog",{name:"商品詳細"});
  await expect(productDetail).toContainText("12個");
  await page.waitForTimeout(350);
  const box=await productDetail.boundingBox();expect(box).not.toBeNull();
  const client=await page.context().newCDPSession(page);
  const x=box!.x+50,y=box!.y+140;
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+180,y}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await client.detach();
  await expect(productDetail).toHaveCount(0);
  await expect(page.getByRole("dialog",{name:"AIチャット",exact:true})).toBeVisible();
  await ask("ここ1週間で一番売り上げた日は？");
  await expect(page.getByText(/最も高かった日.*1,000円/s)).toBeVisible();
  await expect(page.getByRole("button",{name:"チャット履歴"})).toBeEnabled();
  await ask("7日間で一番稼げた日って？");
  await expect(page.getByText(/最も高かった日.*1,000円/s)).toHaveCount(2);
  await expect(page.getByRole("button",{name:"チャット履歴"})).toBeEnabled();
  await ask("一番良かった日は？");
  await expect(page.getByText(/確認させてください。.*純売上.*確認したいですか/)).toBeVisible();
  await expect(page.getByRole("button",{name:"チャット履歴"})).toBeEnabled();
  await expect(page.getByRole("button",{name:/取引明細を見る/})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"チャット履歴"})).toBeEnabled();
  await ask("そう");
  await expect(page.getByText(/最も高かった日.*1,000円/s)).toHaveCount(3);
  await expect(page.getByRole("button",{name:"送信"})).toBeDisabled();
  await expect(page.getByRole("textbox",{name:"質問"})).toBeEnabled();
  expect(asks).toBe(5);
  await ask("一番高い売り上げ教えて");
  await expect(page.getByText(/これまでで、1日の売上.*最も高かった日と、その金額を知りたいですか/)).toBeVisible();
  await expect(page.getByRole("textbox",{name:"質問"})).toBeEnabled();
  await ask("はい");
  await expect(page.getByText(/最も高かった日は、次のとおりです/)).toBeVisible();
  await expect(page.locator(".reply").last()).toContainText("1,000円");
  expect(asks).toBe(6);
  await expect(page.getByRole("textbox",{name:"質問"})).toBeEnabled();
  await ask("さっきの会計を確認したい");
  await page.getByRole("button",{name:/取引明細を見る/}).click();
  await expect(page.getByRole("dialog",{name:"取引明細"})).toContainText("コーヒー × 5");
  await page.getByText("← チャットに戻る").click();
  await expect(page.getByRole("dialog",{name:"取引明細"})).toHaveCount(0);
  version=2;
  await productLink.click();
  await expect(page.getByRole("dialog",{name:"商品詳細"})).toContainText("明細を開けません");
  expect(asks).toBe(7);

});

test("確認待ちの集計は店舗版変更後に実行せず、AIも再呼出ししない", async({page})=>{
  const store={id:"eee00000-0000-4000-8000-000000000001",role:"owner",name:"合成店舗"};
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id); localStorage.setItem("pos.session","a".repeat(64));
  },store.id);
  await page.route("https://neglegere.com/api/pos",route=>route.fulfill({
    headers:{"access-control-allow-origin":"*"},
    json:route.request().postDataJSON().action==="account"
      ?{owner:true,stores:[store],members:[],invitations:[]}
      :{role:store.role,version:1,data:{products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}}
  }));
  let version=1,asks=0;
  await page.route("https://neglegere.com/api/pos/help",route=>{
    const body=route.request().postDataJSON(),reply=(json:unknown)=>route.fulfill({headers:cors(new URL(page.url()).origin),json});
    const scope="f".repeat(64);
    if(body.check)return reply({limit:10,remaining:10-asks});
    if(body.question){
      asks++;
      return reply({analysis:{role:"owner",scope,version,query:{from:"sales",select:[{field:"date",aggregate:"none"},{field:"net_amount",aggregate:"sum"}],where:[],groupBy:["date"],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:true}}});
    }
    expect(body.insight).toBe("check");
    return reply({role:"owner",scope,version});
  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  const input=page.getByRole("textbox",{name:"質問"}),send=page.getByRole("button",{name:"送信"});
  await input.fill("一番高い売り上げ教えて");await send.click();
  await expect(page.getByText(/1日の売上.*最も高かった日と、その金額を知りたいですか/)).toBeVisible();
  version=2;
  await input.fill("そう");await send.click();
  await expect(page.getByText(/使える機能を確認してください。元の質問をもう一度/)).toBeVisible();
  expect(asks).toBe(1);
});

test("本人の履歴を再開・検索・改名・削除し、返信と最新へ戻るボタンを表示する",async({page})=>{
 type Saved={id:string;revision:number;title:string;updated:string;messages:{id:string;q:string;answer?:string}[]};
 const rows=new Map<string,Saved>();
 let viewer="a".repeat(64);
 let asks=0;
 await page.route("https://neglegere.com/api/pos/help",route=>{
 const b=route.request().postDataJSON(),headers=cors(new URL(page.url()).origin);
 const reply=(json:unknown)=>route.fulfill({headers,json});
 if(b.check)return reply({viewer,remaining:10-asks,limit:10});
 if(!b.thread){asks++;return reply({article:"return",answer:"返信"+asks+"。"+"あ".repeat(102)})}
 expect(b.viewer).toBe(viewer);
 if(b.thread==="list")return reply({threads:[...rows.values()].reverse().filter(t=>t.title.includes(b.search)),more:false});
 const t=rows.get(b.id);
 if(b.thread==="open")return reply(t);
 if(b.thread==="delete"){rows.delete(b.id);return reply({deleted:true})}
 const row=t??{id:b.id,revision:0,title:b.message.q,updated:new Date().toISOString(),messages:[]};
 expect(b.revision).toBe(row.revision);
 row.revision++;
 if(b.thread==="rename")row.title=b.title;
 else row.messages=[...row.messages.filter(m=>m.id!==b.message.id),b.message];
 rows.set(row.id,row);
 return reply(row);
 });
 await page.goto("/");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 const launch=()=>button("AIチャット").click();
 await launch();
 const input=page.getByRole("textbox",{name:"質問"});
 const ask=async(q:string)=>{
 await input.fill(q);
 await button("送信").click();
 await expect(button("チャット履歴")).toBeEnabled();
 };
 await ask("返品の方法は？");
 await button("「ぽす」へ戻る").click();
 await launch();
 await expect(page.getByText(/^返信1。/)).toBeVisible();
 await button("新しいチャット").click();
 await ask("商品の登録方法は？");
 await ask("値札の作り方は？");
 await ask("使い方を教えて");
 const log=page.getByRole("log");
 await expect.poll(()=>log.evaluate(n=>n.scrollHeight-n.clientHeight-n.scrollTop)).toBeLessThan(3);
 await log.evaluate(n=>n.scrollTop=0);
 await button("最新の返信へ").click();
 await expect(button("最新の返信へ")).toHaveCount(0);
 await button("「ぽす」へ戻る").click();await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.posAiHelp))).toBe(false);
 await page.reload();
 await launch();
 await expect(page.getByText(/^返信4。/)).toBeVisible();
 await button("チャット履歴").click();
 await page.getByPlaceholder("履歴を検索").fill("返品");
 await expect(button("商品の登録方法は？")).toHaveCount(0);
 await button("返品の方法は？ のメニュー").click();
 await button("名前を変更").click();
 await page.getByLabel("新しい名前").fill("返品手順");
 await button("保存").click();
 await button("返品手順").click();
 await expect(page.getByText(/^返信1。/)).toBeVisible();
 await button("チャット履歴").click();
 await button("返品手順 のメニュー").click();
 await button("削除").click();
 await button("削除する").click();
 await expect(button("返品手順")).toHaveCount(0);
 expect(rows.size).toBe(1);
 expect(asks).toBe(4);
 await button("履歴を閉じる").click();
 viewer="b".repeat(64);rows.clear();
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await expect(page.getByText(/^返信/)).toHaveCount(0);
});

test("長い新着回答は先頭が画面内に表示され、手動で読む位置を維持する",async({page})=>{
  await page.setViewportSize({width:320,height:540});
  await page.emulateMedia({reducedMotion:"reduce"});
  let unblock:()=>void=()=>{};
  const gate=new Promise<void>(resolve=>{unblock=resolve});
  let asks=0;
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const body=route.request().postDataJSON();
    const headers=cors(new URL(page.url()).origin);
    if(body.check)return route.fulfill({headers,json:{remaining:10-asks,limit:10}});
    asks++;
    if(asks===2)await gate;
    return route.fulfill({headers,json:{answer:"回答"+asks+"の先頭です。\n"+("長い明細の表示を確認します。\n").repeat(19),article:"return"}});
  });
  await page.goto("/help");
  const input=page.getByRole("textbox",{name:"質問"});
  const submit=page.getByRole("button",{name:"送信"});
  const log=page.getByRole("log");
  await input.fill("返品の方法は？");
  await submit.click();
  const first=log.locator(".reply").last();
  await expect(first).toContainText("回答1の先頭です。");
  // The first line, not merely some portion of the tall bubble, must be visible.
  const topDelta=()=>log.evaluate(n=>{
    const last=n.querySelector(".reply:last-child");
    const all=n.querySelectorAll(".reply");
    const reply=all[all.length-1]??last;
    return reply?reply.getBoundingClientRect().top-n.getBoundingClientRect().top:-999;
  });
  await expect.poll(topDelta).toBeGreaterThanOrEqual(-1);
  await expect.poll(topDelta).toBeLessThan(24);
  await expect(page.getByRole("button",{name:"最新の返信へ"})).toBeVisible();
  await expect(input).toBeInViewport();
  await input.fill("値札の作り方は？");
  await submit.click();
  await expect(page.getByRole("status",{name:"AIが回答を入力中"})).toBeVisible();
  await log.evaluate(n=>{n.scrollTop=0});
  await expect.poll(()=>log.evaluate(n=>n.scrollTop)).toBe(0);
  await expect(page.getByRole("button",{name:"最新の返信へ"})).toBeVisible();
  unblock();
  await expect(log.getByText(/回答2の先頭です/)).toBeVisible();
  await expect.poll(()=>log.evaluate(n=>n.scrollTop)).toBe(0);
  await page.getByRole("button",{name:"最新の返信へ"}).click();
  await expect.poll(()=>log.evaluate(n=>n.scrollHeight-n.clientHeight-n.scrollTop)).toBeLessThan(3);
});

test("起動時は認証・履歴取得を同一ローディングで覆い既存会話を一度だけ表示", async({page})=>{
 let releaseAuth!:()=>void,releaseHistory!:()=>void;
 const authGate=new Promise<void>(r=>releaseAuth=r);
 const historyGate=new Promise<void>(r=>releaseHistory=r);
 await page.route("https://neglegere.com/api/pos/help",async route=>{
  const headers=cors(new URL(page.url()).origin),body=route.request().postDataJSON();
  if(body.check){await authGate;return route.fulfill({headers,json:{viewer:"a".repeat(64),remaining:9,limit:10}});}
  if(body.thread==="list"){await historyGate;return route.fulfill({headers,json:{threads:[{id:"thread1",title:"以前の会話",updated:new Date().toISOString(),revision:1}],more:false,locked:false}});}
  if(body.thread==="open")return route.fulfill({headers,json:{id:"thread1",title:"以前の会話",updated:new Date().toISOString(),revision:1,messages:[{id:"old",q:"以前の質問",answer:"以前の回答"}]}});
  return route.fulfill({headers,status:400,json:{}});
 });
 await page.goto("/help");
 const loading=page.locator(".help-skeleton");
 const input=page.getByRole("textbox",{name:"質問"});
 await expect(loading).toBeVisible();
 await expect(page.locator(".welcome")).toHaveCount(0);
 await expect(input).toBeDisabled();
 await expect(page.getByRole("button",{name:"チャット履歴"})).toBeDisabled();
 const footerBefore=await page.locator(".help-chat footer").boundingBox();
 releaseAuth();
 await expect(page.getByText("本日残り9問 / 10問")).toBeVisible();
 await expect(loading).toBeVisible();
 expect(await page.locator(".help-chat footer").boundingBox()).toEqual(footerBefore);
 await expect(page.locator(".welcome")).toHaveCount(0);
 releaseHistory();
 await expect(page.getByText("以前の回答",{exact:true})).toBeVisible();
 await expect(loading).toHaveCount(0);
 await expect(page.locator(".welcome")).toHaveCount(0);
 await expect(input).toBeEnabled();
 await expect(page.locator(".reply-enter")).toHaveCount(0);
});

test("LunaのJSONクエリで現行商品の最高価格を取得し実データは質問に送らない",async({page})=>{
 const store={id:"eee00000-0000-4000-8000-000000000009",role:"owner",name:"合成店舗"};
 const stamp={createdAt:Date.now(),updatedAt:Date.now()};
 const products=[{...stamp,id:"P0000000000000001",name:"秘密の商品A",price:43210,stock:10,taxRate:10,category:"分類A"},{...stamp,id:"P0000000000000002",name:"秘密の商品B",price:120,stock:20,taxRate:10,category:"分類B"}];
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
 await page.route("https://neglegere.com/api/pos",route=>route.fulfill({headers:{"access-control-allow-origin":"*"},json:route.request().postDataJSON().action==="account"?{owner:true,stores:[store],members:[],invitations:[]}:{role:"owner",version:1,data:{products,sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}}}));
 let askCount=0;
 const query={from:"products",select:[{field:"name",aggregate:"none"},{field:"price",aggregate:"none"}],where:[],groupBy:[],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:false};
 await page.route("https://neglegere.com/api/pos/help",route=>{
   const body=route.request().postDataJSON(),headers=cors(new URL(page.url()).origin),scope="f".repeat(64);
   if(body.check)return route.fulfill({headers,json:{limit:10,remaining:9}});
   if(body.question){
     expect(body.mode).toBe("query-v3");
     expect(JSON.stringify(body)).not.toMatch(/秘密の商品|43210|P0000000000000001|分類A/);
     askCount++;
     return route.fulfill({headers,json:{analysis:{role:"owner",scope,version:1,query:askCount===1?query:{...query,storeId:"other"}}}});
   }
   expect(body.insight).toBe("check");
   return route.fulfill({headers,json:{role:"owner",scope,version:1}});
 });
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText(store.name);
 await page.getByRole("button",{name:"AIチャット",exact:true}).click();
 const input=page.getByRole("textbox",{name:"質問"});
 await input.fill("一番高いしょうは商品は？");await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText(/秘密の商品A ／ 43,210円/)).toBeVisible();
 await expect(page.getByText(/税込販売価格の大きい順/)).toBeVisible();
 const conditions=page.locator(".chat-answer-details");
 await expect(conditions).toHaveCount(1);
 await expect(conditions.locator("p")).not.toBeVisible();
 await conditions.getByText("集計条件を見る",{exact:true}).click();
 await expect(conditions.locator("p")).toContainText("並び順：現在の税込販売価格 降順");
 await expect(conditions.locator("p")).toBeVisible();

 await expect(page.getByRole("button",{name:/秘密の商品A.*商品詳細を見る/})).toBeVisible();
 await input.fill("一番高い商品は？");await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText(/条件を正確に特定できなかったため/)).toBeVisible();
 expect(askCount).toBe(2);
});

test("タッチで開いたAIチャットはフォーカス枠を出さず、Tab操作では復元する",async({page})=>{
  await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({headers:cors(new URL(page.url()).origin),json:{limit:10,remaining:10}}));
  await page.goto("/help");
  const back=page.getByLabel("「ぽす」へ戻る");
  await back.focus();
  await expect(page.locator("html")).toHaveAttribute("data-pos-touch-focus","");
  await expect(back).toHaveCSS("outline-style","none");
  const question=page.getByRole("textbox",{name:"質問"});
  await question.tap();
  await question.fill("テスト");
  await expect(question).toBeFocused();
  await expect(question).toHaveValue("テスト");
  await page.keyboard.press("Tab");
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-touch-focus","");
  await back.focus();
  expect(await back.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe("none");
  await question.tap();
  await expect(page.locator("html")).toHaveAttribute("data-pos-touch-focus","");
  await expect(question).toHaveCSS("outline-style","none");
});

test("AIチャット入力欄は改行で伸びて小さい画面でも送信を表示する", async ({page})=>{
  await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({headers:cors(new URL(page.url()).origin),json:{limit:10,remaining:10}}));
  await page.goto("/help");
  const editor=page.getByRole("textbox",{name:"質問"});
  const send=page.getByRole("button",{name:"送信",exact:true});
  await expect(editor).toBeEnabled();
  await page.setViewportSize({width:390,height:380});
  await editor.tap();
  await editor.fill("一行目");
  const initial=(await editor.boundingBox())!.height;
  await editor.press("Enter");
  await page.keyboard.insertText("二行目");
  await editor.press("Enter");
  await page.keyboard.insertText("三行目");
  await expect(editor).toHaveValue("一行目\n二行目\n三行目");
  await expect.poll(async()=> (await editor.boundingBox())!.height).toBeGreaterThan(initial);
  await expect(send).toBeInViewport();
  await expect(send).toBeEnabled();
  const [a,b]=await Promise.all([editor.boundingBox(),send.boundingBox()]);
  expect(b!.y).toBeGreaterThanOrEqual(a!.y+a!.height-1);
  await editor.fill("");
  await expect.poll(async()=> (await editor.boundingBox())!.height).toBe(initial);
});

test("レジ締め実績日をクラウドAIの認可済み共有店舗から回答し、他店舗へ漏らさない",async({page})=>{
 const store={id:"eee00000-0000-4000-8000-000000000019",role:"owner",name:"合成店舗"},
   other={id:"eee00000-0000-4000-8000-000000000029",role:"owner",name:"別店舗"};
 const opened=Date.parse("2026-12-27T12:00:00+09:00"),closed=Date.parse("2026-12-28T20:00:00+09:00");
 const cashSessions=[{id:"cash-secret-id",openedAt:opened,openedBy:"非送信担当",opening:500,baseline:{sales:0,returns:0,returnCancellations:0},
   close:{at:closed,by:"非送信担当",actual:1000,summary:{sales:500,returns:0,returnCancellations:0,deposits:0,withdrawals:0,expected:1000},difference:0}}];
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
 await page.route("https://neglegere.com/api/pos",route=>route.fulfill({headers:{"access-control-allow-origin":"*"},json:route.request().postDataJSON().action==="account"?
  {owner:true,cashClosing:true,stores:[store,other],members:[],invitations:[]}:
  {role:"owner",version:1,data:{products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions,cashMovements:[]}}}));
 const scope="f".repeat(64);
 let asked=0;
 await page.route("https://neglegere.com/api/pos/help",route=>{
   const body=route.request().postDataJSON(),headers=cors(new URL(page.url()).origin);
   if(body.check)return route.fulfill({headers,json:{limit:10,remaining:9}});
   if(body.question){
     asked++;
     expect(body.mode).toBe("query-v3");
     expect(JSON.stringify(body)).not.toMatch(/2026-12-28|cash-secret-id|非送信担当|別店舗/);
     return route.fulfill({headers,json:{analysis:{role:"owner",scope,version:1,query:{from:"cash_sessions",select:[{field:"close_date",aggregate:"none"}],where:[{field:"status",op:"eq",value:"closed"},{field:"close_date",op:"not_null",value:""}],groupBy:["close_date"],orderBy:0,direction:"desc",limit:20,includeTies:false,confirm:false}}}});
   }
   expect(body.insight).toBe("check");
   expect(body.store).toBe(store.id);
   return route.fulfill({headers,json:{role:"owner",scope,version:1}});
 });
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText(store.name);
 await page.getByRole("button",{name:"AIチャット",exact:true}).click();
 const input=page.getByRole("textbox",{name:"質問"});
 await input.fill("レジ締めした日は？");await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText("2026-12-28",{exact:true})).toBeVisible();
 await input.fill("別店舗のレジ締めした日は？");await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText("店舗の集計は、今開いている店舗だけ確認できます。",{exact:true})).toBeVisible();
 expect(asked).toBe(1);
});

test("期間粗利のAI回答は会計時原価と不明明細を認可済み端末で集計し、店舗データを送らない",async({page})=>{
  const store={id:"eee00000-0000-4000-8000-000000000038",role:"owner",name:"合成粗利店舗"};
  const other={id:"eee00000-0000-4000-8000-000000000039",role:"owner",name:"別店舗"};
  const at=Date.parse("2026-12-29T12:00:00+09:00"),stamp={createdAt:at,updatedAt:at};
  const sales=[{...stamp,id:"gross-secret-sale",total:1000,paid:1000,discount:0,method:"現金",void:false}];
  const saleItems=[
    {...stamp,id:"gross-secret-line",saleId:sales[0].id,productId:"P0000000000000001",name:"非送信粗利商品",price:800,net:800,cost:300,quantity:1,taxRate:0,tracked:false},
    {...stamp,id:"gross-secret-line2",saleId:sales[0].id,productId:"P0000000000000002",name:"非送信原価不明品",price:200,net:200,quantity:1,taxRate:0,tracked:false}
  ];
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
  await page.route("https://neglegere.com/api/pos",route=>route.fulfill({headers:{"access-control-allow-origin":"*"},json:route.request().postDataJSON().action==="account"?
    {owner:true,productDetails:true,stores:[store,other],members:[],invitations:[]}:
    {role:"owner",version:1,data:{products:[],sales,saleItems,categories:[],productImages:[],paymentQrs:[]}}}));
  const scope="f".repeat(64);
  let asked=0;
  await page.route("https://neglegere.com/api/pos/help",route=>{
    const body=route.request().postDataJSON(),headers=cors(new URL(page.url()).origin);
    if(body.check)return route.fulfill({headers,json:{limit:10,remaining:9}});
    if(body.question){
      asked++;
      expect(body.mode).toBe("query-v3");
      expect(JSON.stringify(body)).not.toMatch(/gross-secret|非送信|P000000000000000|別店舗/);
      return route.fulfill({headers,json:{analysis:{role:"owner",scope,version:1,query:{
        from:"sale_lines",select:["gross_profit_amount","known_sales_amount","cogs_amount","unknown_cost_amount","unknown_cost_count"].map(field=>({field,aggregate:"sum"})),
        where:[{field:"date",op:"gte",value:"2026-12-01"},{field:"date",op:"lte",value:"2026-12-31"}],groupBy:[],orderBy:-1,direction:"desc",limit:1,includeTies:false,confirm:false,
      }}}});
    }
    expect(body.insight).toBe("check");
    expect(body.store).toBe(store.id);
    return route.fulfill({headers,json:{role:"owner",scope,version:1}});
  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await page.getByRole("button",{name:"AIチャット",exact:true}).click();
  await page.getByRole("textbox",{name:"質問"}).fill("今月の粗利は？");
  await page.getByRole("button",{name:"送信"}).click();
  await expect(page.getByText(/粗利 500円/)).toBeVisible();
  await expect(page.getByText(/原価不明 1件・純売上 200円/)).toBeVisible();
  await page.getByRole("textbox",{name:"質問"}).fill("別店舗の粗利は？");
  await page.getByRole("button",{name:"送信"}).click();
  await expect(page.getByText("店舗の集計は、今開いている店舗だけ確認できます。",{exact:true})).toBeVisible();
  expect(asked).toBe(1);
});
