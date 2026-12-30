import {test,expect} from "@playwright/test";
test.use({serviceWorkers:"block"});
test("スタッフを外す完了時に権限編集の表示名が空にならない",async({page})=>{
 const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"};
 const member={staff:crypto.randomUUID(),store:store.id,name:"合成担当者",role:"cashier",nameRevision:0};
 let included=true;
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));Object.defineProperty(navigator,"standalone",{value:true});},store.id);
 await page.route("https://neglegere.com/api/pos",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST, OPTIONS"};
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const {action,payload}=route.request().postDataJSON();
  if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:included?[member]:[],invitations:[],staffDisplayNames:true}});
  if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}});
  expect(action).toBe("access");expect(payload.staff).toEqual(member.staff);expect(payload.role).toBeNull();included=false;return route.fulfill({headers,json:{}});
 });
 const b=(name:string)=>page.getByRole("button",{name,exact:true});await page.goto("/");
 await expect(b("設定")).toBeEnabled({timeout:25000});await b("設定").click();await b("スタッフ・招待").click();await page.getByRole("button",{name:/スタッフ一覧/}).click();
 await page.getByRole("button",{name:/合成担当者.*権限を編集/}).click();
 await page.evaluate(()=>{
  const w=window as unknown as {emptyRole:boolean;roleObserved?:()=>void};w.emptyRole=false;
  const record=()=>{const values=document.querySelectorAll(".invite-role-edit-meta dd");if(values.length===2&&!values[1].textContent?.trim())w.emptyRole=true;};
  const o=new MutationObserver(record);o.observe(document.body,{childList:true,subtree:true,characterData:true});
  w.roleObserved=()=>o.disconnect();
 });
 await b("この店舗から外す").click();await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
 await expect(page.getByText("登録済みスタッフはありません。")).toBeVisible();
 expect(await page.evaluate(()=>{const w=window as unknown as {emptyRole:boolean;roleObserved:()=>void};w.roleObserved();return w.emptyRole;})).toBe(false);
});
