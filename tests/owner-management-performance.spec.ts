import {test,expect,type Page} from "@playwright/test";
type Invitation={id:string;targets:string;expires:number;consumed:number;revoked:number};
async function fixture(page:Page,holdTabAccount=false){
  const store={id:crypto.randomUUID(),name:"合成管理店舗",role:"owner"},staff=crypto.randomUUID();
  const member={store:store.id,staff,name:"合成スタッフ",role:"staff"};
  const invitations:Invitation[]=[];
  let reads=0,accounts=0,issueCalls=0,accessCalls=0,revokeCalls=0,roleLost=false,loseOnInvite=false,loseAfterAccess=false,accountAvailable=true;
  let releaseTabAccount:()=>void=()=>{};const tabAccountGate=new Promise<void>(resolve=>releaseTabAccount=resolve);
  const readCursors:(string|null)[]=[];
  await page.context().route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account"){accounts++;if(holdTabAccount&&accounts===2)await tabAccountGate;if(!accountAvailable)return route.abort("failed");return route.fulfill({headers,json:{owner:!roleLost,stores:[{...store,role:roleLost?"staff":"owner"}],members:roleLost?[]:[member],invitations:roleLost?[]:invitations,deltaSync:true}});}
    if(action==="read"){reads++;readCursors.push(payload?.cursor??null);return route.fulfill({headers,json:{role:roleLost?"staff":"owner",version:1,cursor:"v1",serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products:[]}}});}
    if(action==="access"){accessCalls++;expect(payload.staff).toBe(staff);member.role=payload.role;if(loseAfterAccess)accountAvailable=false;return route.fulfill({headers,json:{}});}
    if(action==="invite"){
      issueCalls++;
      const invitation={id:crypto.randomUUID(),targets:JSON.stringify(payload.targets),expires:Date.now()+1800000,consumed:0,revoked:0};
      invitations.unshift(invitation);if(loseOnInvite)roleLost=true;
      return route.fulfill({headers,json:{code:"MOCK2345",expires:invitation.expires}});
    }
    if(action==="revoke"){revokeCalls++;const item=invitations.find(row=>row.id===payload);if(item)item.revoked=1;return route.fulfill({headers,json:{}});}
    throw Error("Unexpected fixture action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const open=async()=>{
    await page.goto("/");
    await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
    await expect.poll(()=>reads).toBe(1);
    await button("設定").click();
    // Explicit tab navigation intentionally revalidates the current store.
    // This background account→delta read may still be in flight when the
    // Settings menu becomes interactive; it is not a roster mutation.
    // Reproduce the timing race by holding the second account response, then
    // wait for the actual delta publication before the performance baseline.
    if(holdTabAccount){
      try{await expect.poll(()=>accounts).toBe(2);expect(reads).toBe(1);}
      finally{releaseTabAccount();}
    }
    await expect.poll(()=>reads).toBe(2);
    expect(readCursors).toEqual([null,"v1"]);
    await expect(page.locator(".settings-storage-source .shop-storage-tag")).toHaveText("クラウド保存");
    await button("スタッフ・招待").click();
  };
  return {store,member,button,open,counts:()=>({reads,accounts,issueCalls,accessCalls,revokeCalls}),loseOnInvite(){loseOnInvite=true;},loseAfterAccess(){loseAfterAccess=true;},restoreAccount(){accountAvailable=true;}};
}

test("権限変更・招待発行・取消後はアカウント一覧のみ確認し店舗データを再取得しない",async({page})=>{
  const f=await fixture(page,true);await f.open();
  const initial=f.counts();
  expect(initial).toEqual({reads:2,accounts:2,accessCalls:0,issueCalls:0,revokeCalls:0});
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await page.getByRole("button",{name:/合成スタッフ.*権限を編集/}).click();
  await page.getByRole("group",{name:"スタッフの権限"}).getByRole("radio",{name:/レジのみ/}).check();
  await f.button("変更を保存").click();
  await expect(page.getByRole("button",{name:/合成スタッフ.*レジのみ.*権限を編集/})).toBeVisible();
  expect(f.counts()).toEqual({...initial,accounts:initial.accounts+1,accessCalls:1});
  await f.button("戻る").click();
  await page.getByRole("group",{name:"招待する権限"}).getByRole("radio",{name:/スタッフ/}).check();
  await f.button("招待を発行").click();
  await expect(page.getByAltText("招待QRコード")).toBeVisible();
  expect(f.counts()).toEqual({...initial,accounts:initial.accounts+2,accessCalls:1,issueCalls:1});
  await f.button("完了").click();
  await f.button("招待を取消").click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByText("取消済み",{exact:true})).toBeVisible();
  expect(f.counts()).toEqual({...initial,accounts:initial.accounts+3,accessCalls:1,issueCalls:1,revokeCalls:1});
});

test("招待応答直後に管理者権限が失効すればQRとコードを表示しない",async({page})=>{
  const f=await fixture(page);await f.open();f.loseOnInvite();
  await page.getByRole("group",{name:"招待する権限"}).getByRole("radio",{name:/スタッフ/}).check();
  await f.button("招待を発行").click();
  await expect.poll(()=>f.counts().issueCalls).toBe(1);
  await expect.poll(()=>f.counts().accounts).toBeGreaterThan(1);
  await expect(page.getByAltText("招待QRコード")).toHaveCount(0);
  await expect(page.getByText("MOCK2345",{exact:true})).toHaveCount(0);
  await expect(page.locator(".shop-select")).toContainText("スタッフ",{timeout:25000});
});


test("権限変更の応答が成功しても一覧照合できなければ保留操作を保持して再送しない",async({page})=>{
  const f=await fixture(page);await f.open();f.loseAfterAccess();
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await page.getByRole("button",{name:/合成スタッフ.*権限を編集/}).click();
  await page.getByRole("group",{name:"スタッフの権限"}).getByRole("radio",{name:/レジのみ/}).check();
  await f.button("変更を保存").click();
  const recovery=page.getByRole("dialog",{name:"操作の確認と回復"});
  await expect(recovery).toBeVisible({timeout:25000});
  const pending=()=>page.evaluate(id=>new Promise<number>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos-remote-"+id);request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{const db=request.result,tx=db.transaction("pendingSettingsSaves"),count=tx.objectStore("pendingSettingsSaves").count();count.onsuccess=()=>resolve(count.result);count.onerror=()=>reject(count.error);tx.oncomplete=()=>db.close();};
  }),f.store.id);
  expect(await pending()).toBe(1);expect(f.counts().accessCalls).toBe(1);
  f.restoreAccount();
  await recovery.getByRole("button",{name:"もう一度確認する",exact:true}).click();
  await expect.poll(pending).toBe(0);
  expect(f.counts().accessCalls).toBe(1);expect(f.member.role).toBe("cashier");
});
