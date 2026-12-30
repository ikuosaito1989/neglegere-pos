import {test,expect,type Page} from "@playwright/test";
test.use({serviceWorkers:"block",viewport:{width:375,height:667},reducedMotion:"reduce"});
const cors={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
const api="https://neglegere.com/api/pos";
type FrameAudit={frames:number;missing:number;active:boolean};
async function startAudit(page:Page,needle:string,selector="main"){
  await page.evaluate(({needle,selector})=>{
    const audit:FrameAudit={frames:0,missing:0,active:true};
    (window as unknown as {refreshAudit:FrameAudit}).refreshAudit=audit;
    function frame(){if(!audit.active)return;audit.frames++;if(!(document.querySelector<HTMLElement>(selector)?.innerText??"").includes(needle))audit.missing++;requestAnimationFrame(frame);}
    requestAnimationFrame(frame);
  },{needle,selector});
}
async function endAudit(page:Page){
  const audit=await page.evaluate(()=>{const audit=(window as unknown as {refreshAudit:FrameAudit}).refreshAudit;audit.active=false;return audit;});
  expect(audit.frames).toBeGreaterThan(5);expect(audit.missing).toBe(0);
}
test("共有店舗の通常の全件再確認でも初回案内と集計は毎フレーム維持される",async({page,context},info)=>{
  test.setTimeout(120000);
  const store={id:crypto.randomUUID(),name:"合成共有店舗",role:"owner"};
  const origin=new URL(info.project.use.baseURL!).origin;
  await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.addInitScript(s=>{localStorage.setItem("pos.remote",s);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{value:true});},store.id);
  let reads=0,version=1,gate:Promise<void>|undefined,release=()=>{},saleTotal=0;
  const at=Date.now();
  await context.route(api,async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const {action}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers:cors,json:{owner:store.role==="owner",name:"合成利用者",stores:[store],members:[],invitations:[]}});
    if(action==="read"){
      reads++;await gate;
      return route.fulfill({headers:cors,json:{version,role:store.role,data:{products:[],sales:saleTotal?[{id:"demo",createdAt:at,updatedAt:at,total:saleTotal,paid:saleTotal,discount:0,method:"現金",void:false}]:[],saleItems:saleTotal?[{id:"demo-item",saleId:"demo",productId:"Pdemo",name:"合成商品",createdAt:at,updatedAt:at,taxRate:8,price:saleTotal,net:saleTotal,quantity:1,tracked:false}]:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
    }
    throw Error("unexpected synthetic action "+action);
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  const revision=()=>page.evaluate(id=>new Promise<{version?:number;rev?:string;ready?:boolean;tax?:number;reportRevision?:string}>((resolve,reject)=>{
    const q=indexedDB.open("neglegere-pos-remote-"+id);q.onerror=()=>reject(q.error);
    q.onupgradeneeded=()=>q.transaction?.abort();
    q.onsuccess=()=>{const db=q.result;const tx=db.transaction(["sharedSync","reportTotals"]);const s=tx.objectStore("sharedSync").get("snapshot"),t=tx.objectStore("reportTotals").get("global");tx.oncomplete=()=>{db.close();resolve({version:s.result?.version,rev:s.result?.revision,ready:t.result?.ready,tax:t.result?.tax?.[8],reportRevision:t.result?.revision})};tx.onerror=()=>reject(tx.error);};
  }),store.id);
  await expect(button("商品一覧から追加")).toBeEnabled({timeout:30000});
  const nextRead=async(needle:string,selector="main")=>{
    const old=(await revision()).rev,previous=reads;
    gate=new Promise<void>(r=>release=r);
    await startAudit(page,needle,selector);
    try{
      await page.evaluate(()=>window.dispatchEvent(new Event("online")));
      await expect.poll(()=>reads).toBeGreaterThan(previous);
      await page.waitForTimeout(350);
    }finally{release();gate=undefined;}
    await expect.poll(async()=>(await revision()).rev).not.toBe(old);
    await page.waitForTimeout(200);
    await endAudit(page);
  };
  for(const [tab,needle] of [["レジ","会計をはじめましょう"],["商品","まずは商品を登録しましょう"],["バーコード","値札・QRコードを作りましょう"],["売上","売上はここで確認できます"]]){
    await button(tab).click();
    await expect(page.getByRole("heading",{name:needle,exact:true})).toBeVisible({timeout:30000});
    await page.waitForTimeout(200);
    await nextRead(needle);
  }
  // A changed full read must replace all-time projection atomically while
  // an unchanged full read must retain its ready marker (not lazy rebuild).
  saleTotal=120;version++;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect.poll(async()=>(await revision()).tax).toBe(120);
  await expect.poll(async()=>(await revision()).ready).toBe(true);
  await expect(page.locator(".sales-overview .total")).toHaveText("¥120");
  const reportRevision=(await revision()).reportRevision;
  await nextRead("¥120",".sales-overview .total");
  expect((await revision()).reportRevision).toBe(reportRevision);
  await expect.poll(async()=>(await revision()).tax).toBe(120);
});
