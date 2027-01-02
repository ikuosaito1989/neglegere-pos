import {test,expect,type Page} from "@playwright/test";
import QR from "qrcode";
import {readFile} from "node:fs/promises";
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const origin="https://neglegere.com/api/pos";
const cors={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};

test("招待発行カード、履歴状態、共有キャンセルと同じ招待QRのPNG保存",async({page})=>{
 test.setTimeout(90000);
 await page.setViewportSize({width:375,height:667});
 const store={id:crypto.randomUUID(),name:"合成本店",role:"owner"},other={id:crypto.randomUUID(),name:"合成支店",role:"owner"};
 const now=Date.now();
 const invitations=[
  {id:crypto.randomUUID(),targets:JSON.stringify({[store.id]:"cashier"}),expires:now+1200000,consumed:0,revoked:0},
  {id:crypto.randomUUID(),targets:JSON.stringify({[store.id]:"staff"}),expires:now+1000000,consumed:1,revoked:0},
  {id:crypto.randomUUID(),targets:JSON.stringify({[store.id]:"staff"}),expires:now+800000,consumed:0,revoked:1},
  {id:crypto.randomUUID(),targets:JSON.stringify({[store.id]:"staff"}),expires:now-1000,consumed:0,revoked:0},
  {id:crypto.randomUUID(),targets:JSON.stringify({[other.id]:"staff"}),expires:now+1800000,consumed:0,revoked:0},
 ];
 const issued:unknown[]=[],revoked:unknown[]=[];
 const member={staff:crypto.randomUUID(),store:store.id,role:"staff",name:"合成スタッフ"};
 await page.addInitScript(id=>{
  localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));
  const w=window as unknown as {inviteMode:string;inviteCalls:{text?:string;filename?:string;type?:string;bytes?:number[]}[]};
  w.inviteMode="abort";w.inviteCalls=[];
  Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
  Object.defineProperty(navigator,"share",{configurable:true,value:async(data:ShareData)=>{
   const file=data.files?.[0];
   w.inviteCalls.push({text:data.text,filename:file?.name,type:file?.type,bytes:file?Array.from(new Uint8Array(await file.arrayBuffer()).slice(0,8)):undefined});
   if(w.inviteMode==="abort")throw new DOMException("Abort due to cancellation of share.","AbortError");
   if(w.inviteMode==="message-cancel")throw new Error("Abort due to cancellation of share.");
   if(w.inviteMode==="fail")throw new DOMException("private payload","NotAllowedError");
  }});
 },store.id);
 await page.route(origin,async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
  const {action,payload,store:target}=route.request().postDataJSON();let json:unknown={};
  if(action==="account")json={owner:true,stores:[store,other],members:[member],invitations};
  else if(action==="read")json={role:"owner",version:1,data:{products:[],sales:[],saleItems:[],productImages:[],categories:[],paymentQrs:[]}};
  else if(action==="invite"){expect(target).toBe(store.id);issued.push(payload);json={code:"MOCKA234",expires:Date.now()+1800000};}
  else if(action==="revoke"){expect(target).toBe(store.id);revoked.push(payload);const row=invitations.find(i=>i.id===payload);if(row)row.revoked=1;}
  else throw Error("Unexpected synthetic action");
  await route.fulfill({json,headers:cors});
 });
 await page.goto("/");
 await button(page,"設定").click();await button(page,"スタッフ・招待").click();
 const staff=page.getByRole("radio",{name:/スタッフ/}),cashier=page.getByRole("radio",{name:/レジのみ/});
 await expect(staff).not.toBeChecked();await expect(cashier).not.toBeChecked();
 await expect(button(page,"招待を発行")).toBeDisabled();
 await expect(button(page,"招待を発行")).toHaveAccessibleDescription("招待する権限を選んでください。");
 await button(page,"権限の詳細を見る").click();
 await expect(page.getByRole("dialog",{name:"権限について"})).toBeVisible();
 await page.getByRole("dialog",{name:"権限について"}).getByRole("button",{name:"閉じる",exact:true}).click();
 await page.getByRole("button",{name:/スタッフ一覧/}).click();
 await expect(page.locator("[hidden][inert]").filter({has:page.locator(".invite-create")})).toHaveCount(1);
 await expect(page.getByRole("button",{name:/合成スタッフ.*権限を編集/})).toBeVisible();
 await button(page,"戻る").click();
 await page.getByRole("button",{name:/すべて見る/}).click();
 const history=page.locator(".invite-history-row:visible");
 await expect(history).toHaveCount(4);
 await expect(history.locator(".invite-state")).toHaveText(["未使用","使用済み","取消済み","期限切れ"]);
 await expect(history.nth(0).getByRole("button")).toHaveCount(2);
 await expect(history.nth(1).getByRole("button")).toHaveCount(0);
 await expect(history.nth(2).getByRole("button")).toHaveCount(0);
 await expect(history.nth(3).getByRole("button")).toHaveCount(1);
 await history.nth(0).getByRole("button",{name:"招待を取消",exact:true}).click();
 await page.getByRole("dialog").getByRole("button",{name:"キャンセル",exact:true}).click();
 expect(revoked).toHaveLength(0);
 await history.nth(0).getByRole("button",{name:"招待を取消",exact:true}).click();
 await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
 await expect(history.nth(0).locator(".invite-state")).toHaveText("取消済み");
 expect(revoked).toEqual([invitations[0].id]);
 // Expired unused invitations can be reissued, with the previous ID sent to
 // the existing authoritative action only after confirmation.
 await history.nth(3).getByRole("button",{name:"再発行",exact:true}).click();
 await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
 await expect(page.getByAltText("招待QRコード")).toBeVisible();
 expect(issued).toEqual([{targets:{[store.id]:"staff"},previous:invitations[3].id}]);
 await button(page,"完了").click();
 await cashier.check();await button(page,"招待を発行").click();
 await expect(page.getByAltText("招待QRコード")).toBeVisible();
 const qrSrc=await page.getByAltText("招待QRコード").getAttribute("src");
 expect(qrSrc).toMatch(/^data:image\/png;base64,/);
 expect(issued).toEqual([{targets:{[store.id]:"staff"},previous:invitations[3].id},{targets:{[store.id]:"cashier"}}]);
 await expect(page.locator(".invite-code")).toHaveText("MOCKA234");
 await expect(page.locator(".invite-issued-summary")).toContainText("レジのみ");
 await expect(page.locator(".invite-steps")).toContainText("店舗に参加する");
 await button(page,"招待を共有").click();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {inviteCalls:unknown[]}).inviteCalls.length)).toBe(1);
 await expect(page.locator(".notification-toast")).toHaveCount(0);
 await page.evaluate(()=>{(window as unknown as {inviteMode:string}).inviteMode="message-cancel"});
 await button(page,"QR画像を保存").click();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {inviteCalls:unknown[]}).inviteCalls.length)).toBe(2);
 await expect(page.locator(".notification-toast")).toHaveCount(0);
 const share=await page.evaluate(()=>(window as unknown as {inviteCalls:{text?:string;filename?:string;type?:string;bytes?:number[]}[]}).inviteCalls);
 expect(share[0].text).toContain("招待コード：MOCKA234");
 expect(share[1]).toMatchObject({filename:"ぽす-招待QR.png",type:"image/png",bytes:[137,80,78,71,13,10,26,10]});
 await page.evaluate(()=>{(window as unknown as {inviteMode:string}).inviteMode="fail"});
 await button(page,"招待を共有").click();
 await expect(page.getByText("招待を共有できませんでした。招待文をコピーしてください。",{exact:true})).toBeVisible();
 await page.evaluate(()=>{(window as unknown as {inviteMode:string}).inviteMode="ok";Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>false})});
 const saved=page.waitForEvent("download");await button(page,"QR画像を保存").click();
 const download=await saved;expect(download.suggestedFilename()).toBe("ぽす-招待QR.png");
 expect(await readFile((await download.path())!)).toEqual(Buffer.from(qrSrc!.split(",")[1],"base64"));
 expect(issued).toHaveLength(2);
 await page.getByText("招待文を確認",{exact:true}).click();await expect(page.getByText(/招待コード：MOCKA234/)).toBeVisible();
 await page.emulateMedia({colorScheme:"dark"});await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("カメラと保存画像の招待QRは端末内解析し、サーバーの期限・一度限り・競合を必ず確認",async({page})=>{
 test.setTimeout(90000);
 await page.setViewportSize({width:375,height:667});
 const stores=[{id:crypto.randomUUID(),name:"合成一号店",role:"cashier"},{id:crypto.randomUUID(),name:"合成二号店",role:"staff"}];
 const previews:string[]=[],joins:string[]=[];let consumed=false;
 await page.route(origin,async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
  const {action,payload}=route.request().postDataJSON();let json:unknown, status=200;
  if(action==="account")json={owner:false,name:"合成スタッフ",stores,members:[],invitations:[]};
  else if(action==="preview"){
   expect(Object.keys(payload)).toEqual(["code"]);previews.push(payload.code);
   if(payload.code==="OLDX1234"||(payload.code==="MOCKA234"&&consumed)){json={error:"招待が無効です。再発行を依頼してください"};status=400;}
   else json={stores,expires:Date.now()+1800000};
  }else if(action==="join"){
   expect(Object.keys(payload).sort()).toEqual(["code","name"]);joins.push(payload.code);
   if(payload.code==="RACE1234"){json={error:"招待が無効です。再発行を依頼してください"};status=409;}
   else{expect(payload.code).toBe("MOCKA234");expect(payload.name).toBe("合成スタッフ");consumed=true;json={token:"b".repeat(64)};}
  }else throw Error("Unexpected synthetic action");
  await route.fulfill({status,json,headers:cors});
 });
 await page.goto("/");await button(page,"設定").click();await button(page,"店舗に参加する").click();
 const image=page.getByLabel("QR画像を読み込む",{exact:true}),camera=page.getByLabel("QRを読み取る",{exact:true});
 await expect(camera).toHaveAttribute("capture","environment");await expect(image).not.toHaveAttribute("capture");
 async function load(input:typeof image,value:string){
   await input.setInputFiles({name:"mock-qr.png",mimeType:"image/png",buffer:await QR.toBuffer(value,{width:360})});
 }
 await load(image,"https://example.invalid/#invite=MOCKA234");
 await expect(page.locator(".invite-error[role=alert]")).toContainText("商品や決済のQRは参加に使えません");
 await load(image,"P0000000000000001");
 await expect(page.locator(".invite-error[role=alert]")).toContainText("商品や決済のQRは参加に使えません");
 expect(previews).toEqual([]);
 await image.setInputFiles({name:"invalid.png",mimeType:"image/png",buffer:Buffer.from("not an image")});
 await expect(page.locator(".invite-error[role=alert]")).toContainText("QR画像を読み込めませんでした");
 await load(camera,"OLDX1234");
 await expect(page.locator(".invite-error[role=alert]")).toContainText("期限切れ・使用済み・取消済み");
 await load(image,"RACE1234");
 await expect(page.getByText("招待内容を確認",{exact:true})).toBeVisible();
 await expect(button(page,"参加する")).toHaveAccessibleDescription("表示名を入力してください。");
 await expect(page.getByText("合成一号店 ・ レジのみ",{exact:true})).toBeVisible();
 expect(joins).toEqual([]);
 await page.getByPlaceholder("表示名").fill("合成スタッフ");await button(page,"参加する").click();
 await expect(page.locator(".invite-error[role=alert]")).toContainText("期限切れ・使用済み・取消済み");
 expect(joins).toEqual(["RACE1234"]);
 await button(page,"招待を確認し直す").click();
 await load(image,"https://pos.neglegere.com/#invite=MOCKA234");
 await expect(page.getByText("招待内容を確認",{exact:true})).toBeVisible();
 await page.getByPlaceholder("表示名").fill("合成スタッフ");await button(page,"参加する").click();
 await expect(page.getByText("店舗に参加しました",{exact:true})).toBeVisible();
 await expect(button(page,"招待を確認")).toBeVisible();
 await load(image,"MOCKA234");await expect(page.locator(".invite-error[role=alert]")).toContainText("期限切れ・使用済み・取消済み");
 expect(previews).toEqual(["OLDX1234","RACE1234","MOCKA234","MOCKA234"]);expect(joins).toEqual(["RACE1234","MOCKA234"]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
