import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import Papa from "papaparse";

test("管理者だけ店舗別スタッフ表示名を編集し、結果不明や競合を再確認する",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  test.setTimeout(90000);
  page.setDefaultTimeout(10000);
  const store={id:crypto.randomUUID(),name:"合成店舗A",role:"owner"};
  const other={id:crypto.randomUUID(),name:"合成店舗B",role:"owner"};
  const person=crypto.randomUUID();
  const member={store:store.id,staff:person,name:"合成スタッフ",role:"staff",nameRevision:0};
  const otherMember={...member,store:other.id,name:"別店舗の名前"};
  const payloads:unknown[]=[];
  let next:"normal"|"lost"|"conflict"|"denied"="normal";
  let capability=true;
  let accountAvailable=true;
  const cors={"access-control-allow-origin":"*"};
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","a".repeat(64));
  },store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action,store:target,payload}=route.request().postDataJSON();
    if(action==="account"){
      if(!accountAvailable)return route.abort("failed");
      return route.fulfill({json:{owner:true,stores:[store,other],members:[member,otherMember],invitations:[],staffDisplayNames:capability},headers:cors});
    }
    if(action==="read")return route.fulfill({json:{role:store.role,version:1,data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}},headers:cors});
    expect(action).toBe("staffDisplayName");expect(target).toBe(store.id);
    expect(route.request().headers()["authorization"]).toBe("Bearer "+"a".repeat(64));
    expect(Object.keys(payload).sort()).toEqual(["name","revision","staff"]);
    expect(payload.staff).toBe(person);payloads.push(payload);
    expect(payload.revision).toBe(member.nameRevision);
    if(next==="conflict"){member.name="別端末の変更";member.nameRevision++;return route.fulfill({status:400,json:{error:"表示名またはスタッフ一覧が更新されました。開き直して確認してください"},headers:cors});}
    if(next==="denied")return route.fulfill({status:400,json:{error:"この店舗では同じ表示名を使用できません。別の名前を指定してください"},headers:cors});
    member.name=payload.name;member.nameRevision++;
    if(next==="lost"){accountAvailable=false;return route.abort("failed");}
    return route.fulfill({json:{name:member.name,revision:member.nameRevision},headers:cors});
  });
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  const enter=async()=>{
    await btn("設定").click();
    await btn("スタッフ・招待").click();
    await page.getByRole("button",{name:/スタッフ一覧.*登録済みスタッフを見る/}).click();
  };
  const edit=async()=>{
    await btn(member.name+"の表示名を編集").click();
    await expect(page.getByRole("heading",{name:"スタッフの表示名編集"})).toBeVisible();
  };
  await page.goto("/");
  await expect(btn("設定")).toBeEnabled();
  await enter();
  await expect(page.getByText(otherMember.name,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:/合成スタッフ.*権限を編集/})).toBeVisible();
  await edit();
  const input=page.getByRole("textbox",{name:"表示名",exact:true});
  await expect(input).toHaveValue("合成スタッフ");
  if(process.env.POS_CAPTURE_NAME){await page.waitForTimeout(450);await page.screenshot({path:process.env.POS_CAPTURE_NAME});}
  await expect(btn("表示名を保存")).toBeDisabled();
  await input.fill(" ");
  await expect(btn("表示名を保存")).toBeDisabled();
  await input.fill("管理者");
  await expect(btn("表示名を保存")).toBeDisabled();
  await input.fill("新しい担当者");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await btn("表示名を保存").click();
  await expect(btn("新しい担当者の表示名を編集")).toBeVisible();
  expect(payloads).toHaveLength(1);
  expect(otherMember.name).toBe("別店舗の名前");
  await edit();
  await input.fill("入力を取消");
  await btn("キャンセル").click();
  await expect(page.getByText("変更を破棄しますか？",{exact:true})).toBeVisible();
  await btn("編集を続ける").click();
  await expect(input).toHaveValue("入力を取消");
  await btn("キャンセル").click();await btn("破棄して戻る").click();
  await expect(btn("新しい担当者の表示名を編集")).toBeVisible();
  expect(payloads).toHaveLength(1);
  await edit();
  next="denied";await input.fill("重複名");await btn("表示名を保存").click();
  await expect(page.getByRole("alert").filter({hasText:"同じ表示名"})).toBeVisible();
  await expect(input).toHaveValue("重複名");
  next="lost";await input.fill("応答不明の名前");await btn("表示名を保存").click();
  await expect(btn("保存結果を確認")).toBeVisible();
  await expect(input).toHaveValue("応答不明の名前");
  await page.getByRole("dialog",{name:"操作の確認と回復"}).getByRole("button",{name:"戻る",exact:true}).click();
  accountAvailable=true;await btn("保存結果を確認").click();
  await expect(btn("応答不明の名前の表示名を編集")).toBeVisible();
  expect(payloads).toHaveLength(3);
  await edit();next="conflict";await input.fill("古い画面から変更");
  await btn("表示名を保存").click();
  await expect(page.getByRole("alert").filter({hasText:"開き直して確認"})).toBeVisible();
  await expect(btn("表示名を保存")).toBeDisabled();
  await btn("キャンセル").click();
  await expect(btn("別端末の変更の表示名を編集")).toBeVisible();
  await btn("保存結果を確認する").click();
  await expect(btn("未確定の操作を破棄")).toBeVisible();
  await btn("未確定の操作を破棄").click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect(btn("未確定の操作を破棄")).toHaveCount(0);
  capability=false;
  await page.reload();await enter();
  await expect(btn("別端末の変更の表示名を編集")).toHaveCount(0);
  await expect(page.getByText(/別端末の変更.*権限を編集/)).toBeVisible();
  expect(payloads).toHaveLength(4);
});

test("スタッフ・レジのみには表示名編集を表示しない",async({page})=>{
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"staff"};
  let writes=0;
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action}=route.request().postDataJSON();
    if(action!=="account"&&action!=="read"){writes++;return route.fulfill({status:400,json:{error:"権限がありません"}});}
    return route.fulfill({headers:{"access-control-allow-origin":"*"},json:action==="account"?{owner:false,stores:[store],members:[],invitations:[],staffDisplayNames:false}:{role:store.role,version:1,data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await expect(page.getByRole("button",{name:"スタッフ・招待",exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:/表示名を編集/})).toHaveCount(0);
  store.role="cashier";await page.reload();
  await page.getByRole("button",{name:"レジ",exact:true}).click();
  await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled();
  await expect(page.getByRole("button",{name:"売上",exact:true})).toBeDisabled();
  expect(writes).toBe(0);
});

test("権限編集の2択と店舗から外す操作は独立し、確認と再招待は対象店舗だけ",async({page})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  page.setDefaultTimeout(10000);
  const store={id:crypto.randomUUID(),name:"合成店舗A",role:"owner"};
  const other={id:crypto.randomUUID(),name:"合成店舗B",role:"owner"};
  const staff=crypto.randomUUID(),member={staff,store:store.id,name:"合成担当者",role:"staff",nameRevision:0};
  const otherMember={...member,store:other.id,role:"staff",name:"別店舗の担当者"};
  let included=true,failRemoval=true,inviteCount=0;
  const accesses:unknown[]=[];
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action,store:target,payload}=route.request().postDataJSON();
    const headers={"access-control-allow-origin":"*"};
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store,other],members:[...(included?[member]:[]),otherMember],invitations:[],staffDisplayNames:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}});
    expect(target).toBe(store.id);
    if(action==="access"){
      expect(payload.staff).toBe(staff);expect(payload.expectedRole).toBe(member.role);
      accesses.push(payload);
      if(payload.role===null){
        if(failRemoval)return route.abort("failed");
        included=false;
      }else member.role=payload.role;
      return route.fulfill({headers,json:{}});
    }
    expect(action).toBe("invite");expect(payload.targets).toEqual({[store.id]:"staff"});inviteCount++;
    return route.fulfill({headers,json:{code:"MOCKX234",expires:Date.now()+1800000}});
  });
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  const memberButton=()=>page.getByRole("button",{name:/合成担当者.*権限を編集/});
  await page.goto("/");await expect(btn("QR・バーコードをスキャン")).toBeEnabled({timeout:20000});
  await btn("設定").click();await btn("スタッフ・招待").click();
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await memberButton().click();
  const roles=page.getByRole("group",{name:"スタッフの権限"});
  await expect(roles.getByRole("radio")).toHaveCount(2);
  await expect(roles.getByRole("radio",{name:/スタッフ/})).toBeChecked();
  await expect(btn("変更を保存")).toBeDisabled();
  await expect(btn("この店舗から外す")).toBeVisible();
  await expect(page.getByText("他の店舗やアカウントは削除されません")).toBeVisible();
  await roles.getByRole("radio",{name:/レジのみ/}).check();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if(process.env.POS_CAPTURE_ROLE){await page.addStyleTag({content:"nextjs-portal{display:none!important}"});await page.waitForTimeout(450);await page.screenshot({path:process.env.POS_CAPTURE_ROLE});}
  await btn("変更を保存").click();await expect(memberButton()).toContainText("レジのみ");
  expect(accesses).toHaveLength(1);
  await memberButton().click();await expect(roles.getByRole("radio",{name:/レジのみ/})).toBeChecked();
  await btn("この店舗から外す").click();
  const dialog=page.getByRole("dialog",{name:"確認"});
  await expect(dialog).toContainText("合成店舗A");await expect(dialog).toContainText("合成担当者");
  await expect(dialog).toContainText("アクセス権を失います");await expect(dialog).toContainText("確定済みの会計履歴は削除されません");
  await dialog.getByRole("button",{name:"キャンセル",exact:true}).click();
  expect(accesses).toHaveLength(1);
  await btn("この店舗から外す").click();await dialog.getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByRole("alert").filter({hasText:"変更結果を確認できませんでした"})).toBeVisible();
  await page.getByRole("dialog",{name:"操作の確認と回復"}).getByRole("button",{name:"戻る",exact:true}).click();
  expect(included).toBe(true);
  failRemoval=false;
  await btn("この店舗から外す").click();await dialog.getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByText("登録済みスタッフはありません。")).toBeVisible();
  expect(accesses).toHaveLength(3);expect(otherMember.role).toBe("staff");
  await btn("戻る").click();
  await expect(btn("招待を発行")).toBeDisabled();
  await page.getByRole("group",{name:"招待する権限"}).getByRole("radio",{name:/スタッフ/}).check();
  await btn("招待を発行").click();await expect(page.getByText("相手にこのQRを見せる",{exact:true})).toBeVisible();
  expect(inviteCount).toBe(1);
});

test("送信中に通信断・再起動しても同一管理者の表示名操作だけ復元し再送しない",async({page,context})=>{
  test.setTimeout(90000);
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"},staff=crypto.randomUUID();
  const tokenA="a".repeat(64),tokenB="b".repeat(64);
  const member={staff,store:store.id,name:"変更前",role:"staff",nameRevision:0};
  let writes=0;
  const release=Promise.withResolvers<void>();
  await page.addInitScript(({id,token})=>{if(!localStorage.getItem("pos.remote"))localStorage.setItem("pos.remote",id);if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session",token);Object.defineProperty(navigator,"standalone",{value:true});},{id:store.id,token:tokenA});
  await page.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON(),a=route.request().headers().authorization==="Bearer "+tokenA;
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[a?member:{...member,name:"別管理者の名前",nameRevision:0}],invitations:[],staffDisplayNames:true,offlineCheckout:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,serverTime:Date.now(),data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]},offlineGrant:{actor:a?"synthetic-owner-a":"synthetic-owner-b",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}}}});
    expect(action).toBe("staffDisplayName");expect(a).toBe(true);expect(payload.revision).toBe(0);
    writes++;member.name=payload.name;member.nameRevision++;await release.promise;return route.abort("failed");
  });
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  const pending=()=>page.evaluate(id=>new Promise<number>((resolve,reject)=>{const req=indexedDB.open("neglegere-pos-remote-"+id);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction("pendingSettingsSaves"),r=tx.objectStore("pendingSettingsSaves").count();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();};}),store.id);
  const staffOverview=async()=>{await btn("設定").click();await btn("スタッフ・招待").click();};
  await page.goto("/");await expect(btn("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  await staffOverview();await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await btn("変更前の表示名を編集").click();await page.getByRole("textbox",{name:"表示名",exact:true}).fill("未確定の入力");
  await btn("表示名を保存").click();await expect.poll(()=>writes).toBe(1);expect(await pending()).toBe(1);
  await context.setOffline(true);release.resolve();
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:20000});
  await context.setOffline(false);
  await page.evaluate(token=>localStorage.setItem("pos.session",token),tokenB);await page.reload();
  await expect(btn("設定")).toBeEnabled({timeout:25000});await staffOverview();
  await expect(page.getByText("未確定の入力",{exact:false})).toHaveCount(0);
  await expect(btn("保存結果を確認する")).toHaveCount(0);
  await page.getByRole("button",{name:/スタッフ一覧/}).click();await btn("別管理者の名前の表示名を編集").click();
  await expect(page.getByRole("textbox",{name:"表示名",exact:true})).toHaveValue("別管理者の名前");
  expect(await pending()).toBe(1);
  await page.evaluate(token=>localStorage.setItem("pos.session",token),tokenA);await page.reload();
  await expect(btn("設定")).toBeEnabled({timeout:25000});await staffOverview();
  await expect(page.getByText("表示名：未確定の入力",{exact:true})).toBeVisible();
  await btn("保存結果を確認する").click();
  await expect.poll(pending,{timeout:20000}).toBe(0);expect(writes).toBe(1);
});

test("外す操作の応答欠落後は対象者がいなくても一覧から照合できる",async({page,context})=>{
  test.setTimeout(90000);
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"},member={staff:crypto.randomUUID(),name:"合成スタッフ",role:"staff",nameRevision:0,store:""};
  member.store=store.id;
  let included=true,writes=0;
  const release=Promise.withResolvers<void>();
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));Object.defineProperty(navigator,"standalone",{value:true});},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:included?[member]:[],invitations:[],offlineCheckout:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,serverTime:Date.now(),data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]},offlineGrant:{actor:"synthetic-owner",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}}}});
    expect(action).toBe("access");expect(payload.staff).toBe(member.staff);expect(payload.role).toBeNull();expect(payload.expectedRole).toBe("staff");
    writes++;included=false;await release.promise;return route.abort("failed");
  });
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");await expect(btn("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  await btn("設定").click();await btn("スタッフ・招待").click();await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await page.getByRole("button",{name:/合成スタッフ.*権限を編集/}).click();await btn("この店舗から外す").click();await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect.poll(()=>writes).toBe(1);await context.setOffline(true);release.resolve();await context.setOffline(false);await page.reload();
  await expect(btn("設定")).toBeEnabled({timeout:25000});await btn("設定").click();await btn("スタッフ・招待").click();
  await expect(page.getByText("スタッフ一覧に現在ありません",{exact:true})).toBeVisible();
  await btn("保存結果を確認する").click();
  await expect(btn("保存結果を確認する")).toHaveCount(0);
  expect(writes).toBe(1);
});

// Synthetic cross-origin responses are routed by Playwright. Block the
// production service worker in this fixture only; WebKit otherwise sends
// a newly SW-controlled page's requests outside the interception.
test.describe("スタッフ本人の店舗別表示名の共有APIモック",()=>{
test.use({serviceWorkers:"block"});
test("スタッフ本人の店舗別名・権限を確認し、再取得・店舗切替・退出後の認可を反映する",async({page,context})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  const store={id:crypto.randomUUID(),name:"手作りマルシェ",role:"staff",displayName:"新しい担当者"};
  const other={id:crypto.randomUUID(),name:"はな雑貨店",role:"cashier",displayName:"花子"};
  let stores=[store,other],oldApi=false,leaveCalls=0;
  const token="a".repeat(64);
  await page.addInitScript(({id,token})=>{
    if(!sessionStorage.getItem("synthetic-seeded")){
      localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session",token);
      sessionStorage.setItem("synthetic-seeded","1");
    }
    Object.defineProperty(navigator,"standalone",{value:true});
  },{id:store.id,token});
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,store:target}=route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe("Bearer "+token);
    if(action==="account")return route.fulfill({headers,json:{owner:false,name:"招待時の名前",stores:stores.map(s=>oldApi?{id:s.id,name:s.name,role:s.role}:s),members:[],invitations:[]}});
    if(action==="read"){
      const member=stores.find(s=>s.id===target);
      if(!member)return route.fulfill({headers,status:403,json:{error:"店舗の権限がありません"}});
      return route.fulfill({headers,json:{role:member.role,version:1,data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}});
    }
    if(action==="leave"){expect(target).toBe(store.id);leaveCalls++;stores=stores.filter(s=>s.id!==target);return route.fulfill({headers,json:{}});}
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const enter=async()=>{
    await expect(button("設定")).toBeEnabled({timeout:25000});
    await button("設定").click();
    await expect(button("アカウント管理")).toBeVisible();
    await button("アカウント管理").click();
    await expect(page.getByRole("heading",{name:"アカウント管理"})).toBeVisible();
  };
  await page.goto("/");
  await enter();
  const current=page.locator(".staff-account-current");
  await expect(current).toContainText("あなたの名前");
  await expect(current).toContainText(store.displayName);
  await expect(current).toContainText("スタッフ");
  await expect(page.getByText("招待時の名前",{exact:true})).toHaveCount(0);
  await expect(page.getByRole("article",{name:other.name})).toContainText(other.displayName);
  await expect(page.getByRole("article",{name:other.name})).toContainText("レジのみ");
  await expect(page.getByRole("button",{name:/表示名を編集/})).toHaveCount(0);
  if(process.env.POS_CAPTURE_STAFF_ACCOUNT){
    await page.setViewportSize({width:390,height:844});
    await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
    await page.waitForTimeout(450);await page.screenshot({path:process.env.POS_CAPTURE_STAFF_ACCOUNT});
    await page.setViewportSize({width:375,height:667});
  }
  await button("戻る").click();
  await expect(button("アカウント管理")).toContainText(store.displayName);
  store.displayName="更新された担当者"+"あ".repeat(30);
  await button("レジ").click();await enter();
  await expect(current).toContainText(store.displayName);
  await expect(page.getByText("新しい担当者",{exact:true})).toHaveCount(0);
  await page.setViewportSize({width:320,height:568});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button("戻る").click();
  await expect(button("アカウント管理")).toContainText(store.displayName);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({width:375,height:667});
  await button("アカウント管理").click();
  // A legacy server does not falsely claim the original name is the latest store name.
  oldApi=true;await button("レジ").click();await enter();
  await expect(current).toContainText("最新の名前は確認できません");
  await expect(current).toContainText("参加時の名前");
  await expect(page.getByRole("article",{name:other.name})).toContainText("未確認");
  oldApi=false;
  await button("レジ").click();await enter();
  await expect(current).toContainText(store.displayName);
  await page.locator(".shop-select").click();
  await button(other.name+" ・ レジのみ").click();
  await enter();
  await expect(current).toContainText(other.displayName);
  await expect(current).toContainText("レジのみ");
  // Leave a different store. The active cashier membership and name survive.
  const exit=button(store.name+" から退出");
  await exit.click();
  const confirm=page.getByRole("dialog",{name:"確認"});
  await expect(confirm).toContainText(store.name);
  await confirm.getByRole("button",{name:"キャンセル",exact:true}).click();
  expect(leaveCalls).toBe(0);
  await exit.click();await confirm.getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByRole("article",{name:store.name})).toHaveCount(0);
  await expect(current).toContainText(other.displayName);
  expect(leaveCalls).toBe(1);
  // Revocation while the screen is open must not leave any old name visible.
  stores=[];
  await button("レジ").click(); // actual tab revalidation, not a fabricated lifecycle event
  await expect(page.getByRole("alert").filter({hasText:"店舗の権限がありません"})).toBeVisible({timeout:20000});
  await expect(current).toHaveCount(0);
  await expect(page.getByText(other.displayName,{exact:true})).toHaveCount(0);
});

test("保留からの新規会計はサーバー確定の担当者名を履歴・売上明細CSVで使い、過去名は変えない",async({page,context})=>{
  test.setTimeout(90000);
  const store={id:crypto.randomUUID(),name:"担当名確認店舗",role:"staff",displayName:"旧担当"};
  const now=new Date("2026-12-30T12:00:00+09:00").getTime();
  await page.clock.setFixedTime(now);
  const product={id:"P1234567890ABCDEF",name:"新規会計商品",price:210,taxRate:0,stock:3,category:"",createdAt:now-2000,updatedAt:now-2000};
  const saleRows=[{id:crypto.randomUUID(),cashier:"旧担当",total:120,paid:120,discount:0,method:"現金",cashPayment:true,void:false,createdAt:now-10000,updatedAt:now-10000}];
  const itemRows=[{id:crypto.randomUUID(),saleId:saleRows[0].id,productId:product.id,name:"過去会計商品",price:120,quantity:1,taxRate:0,net:120,tracked:true,createdAt:now-10000,updatedAt:now-10000}];
  const grant={actor:"synthetic-staff",issuedAt:now-1000,expiresAt:now+600000,proofs:{[product.id]:"synthetic-proof"}};
  let version=1;
  const checkoutIds=new Set<string>();
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));
    Object.defineProperty(navigator,"standalone",{value:true});
  },store.id);
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,store:target,payload}=route.request().postDataJSON();
    expect(target).toBe(store.id);
    if(action==="account")return route.fulfill({headers,json:{owner:false,name:"旧担当",stores:[store],members:[],invitations:[],offlineCheckout:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"staff",version,data:{products:[product],sales:saleRows,saleItems:itemRows,categories:[],productImages:[],paymentQrs:[]},offlineGrant:grant}});
    if(action==="checkout"){
      expect(payload).not.toHaveProperty("cashier");expect(payload).not.toHaveProperty("displayName");expect(payload).not.toHaveProperty("name");
      expect(payload.lines[0]).toMatchObject({id:product.id,quantity:1,price:210});
      if(!checkoutIds.has(payload.id)){
        checkoutIds.add(payload.id);version++;product.stock--;product.updatedAt=now+version;
        const sale={id:payload.id,cashier:store.displayName,total:210,paid:210,discount:0,method:"現金",cashPayment:true,void:false,createdAt:now,updatedAt:now};
        const item={id:crypto.randomUUID(),saleId:sale.id,productId:product.id,name:product.name,price:210,quantity:1,taxRate:0,net:210,tracked:true,createdAt:now,updatedAt:now};
        saleRows.push(sale);itemRows.push(item);
      }
      return route.fulfill({headers,json:{version,products:[product],sales:saleRows.filter(s=>s.id===payload.id),saleItems:itemRows.filter(s=>s.saleId===payload.id),cashSessions:[],cashMovements:[]}});
    }
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,product.name);
  await button("保留").click();
  await expect(page.getByRole("button",{name:/保留中の会計/})).toContainText("1");
  store.displayName="新担当";
  await button("設定").click();
  await expect(button("アカウント管理")).toContainText("新担当");
  await button("レジ").click();
  await page.getByRole("button",{name:/保留中の会計/}).click();
  await page.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"再開",exact:true}).click();
  await button("会計へ進む").click();
  await page.getByLabel("お預かり（円）").fill("210");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible({timeout:25000});
  await expect.poll(()=>checkoutIds.size).toBe(1);
  await button("売上").click();
  await page.locator("summary").filter({hasText:"¥210"}).first().click();
  await expect(page.getByText("担当 新担当",{exact:true})).toBeVisible();
  await page.locator("summary").filter({hasText:"¥120"}).first().click();
  await expect(page.getByText("担当 旧担当",{exact:true})).toBeVisible();
  await page.getByLabel("帳票",{exact:true}).selectOption("売上明細表");
  const download=page.waitForEvent("download");
  await button("CSVを保存").click();
  const csv=Papa.parse<Record<string,string>>(await readFile(await (await download).path(),"utf8"),{header:true,skipEmptyLines:true});
  expect(csv.data.map(row=>[row["商品名"],row["担当者"]])).toEqual([["過去会計商品","旧担当"],["新規会計商品","新担当"]]);
});

});
