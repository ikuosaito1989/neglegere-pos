import {test,expect} from "@playwright/test";
test.use({serviceWorkers:"block",viewport:{width:375,height:667},reducedMotion:"reduce"});
test("1万商品: レジ基本・設定・売上では全商品走査せず商品検索と印刷でのみ読み込む",async({page},info)=>{
  test.setTimeout(120000);
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"standalone",{value:true});
    const counters={catalog:0};
    Object.defineProperty(window,"catalogAudit",{value:counters});
    for(const key of ["openCursor","getAll"] as const){
      const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
      Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
        if(this.objectStore.name==="products"&&this.name==="updatedAt")counters.catalog++;
        return original.apply(this,args);
      }});
    }
  });
  const origin=new URL(info.project.use.baseURL!).origin;
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await expect(b("商品一覧から追加")).toBeEnabled({timeout:30000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos");
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      for(let i=1;i<=10000;i++)store.put({id:"P"+String(i).padStart(16,"0"),productNumber:i,name:i===10000?"靴下":"合成"+i,price:100,stock:10,taxRate:0,category:"雑貨",createdAt:i,updatedAt:i});
    };
  }));
  await page.reload();
  const count=()=>page.evaluate(()=>(window as unknown as {catalogAudit:{catalog:number}}).catalogAudit.catalog);
  await expect(b("商品一覧から追加")).toBeEnabled({timeout:30000});
  await expect(page.getByRole("group",{name:"売れ筋商品"}).getByRole("button")).toHaveCount(3);
  expect(await count()).toBe(0);
  await b("設定").click();await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
  await b("売上").click();await expect(page.getByRole("main",{name:"売上"})).toBeVisible();
  expect(await count()).toBe(0);
  await b("レジ").click();await expect(b("商品一覧から追加")).toBeEnabled();
  expect(await count()).toBe(0);
  const auditFrames=()=>page.evaluate(()=>{const audit={frames:0,empty:0,loading:0,overlaps:0,unbranded:0,active:true};(window as unknown as {catalogFrames:typeof audit}).catalogFrames=audit;function sample(){if(!audit.active)return;audit.frames++;const body=document.querySelector("main")?.innerText??"";if(document.querySelector("main .catalog-preparing")||body.includes("商品を読み込み中"))audit.loading++;const overlays=Array.from(document.querySelectorAll(".loading-overlay[data-loading]")).filter(e=>e.getClientRects().length);if(overlays.length>1)audit.overlaps++;if(overlays.some(e=>!e.querySelector(".pos-logo")||!e.querySelector("[role=progressbar]")))audit.unbranded++;if(!document.querySelector("main")?.innerText.trim())audit.empty++;requestAnimationFrame(sample);}requestAnimationFrame(sample);});
  const finishFrames=async()=>{const audit=await page.evaluate(()=>{const audit=(window as unknown as {catalogFrames:{frames:number;loading:number;empty:number;overlaps:number;unbranded:number;active:boolean}}).catalogFrames;audit.active=false;return audit;});expect(audit.frames).toBeGreaterThan(0);expect(audit.loading).toBe(0);expect(audit.empty).toBe(0);expect(audit.overlaps).toBe(0);expect(audit.unbranded).toBe(0);};
  await auditFrames();
  await b("商品一覧から追加").click();
  const input=page.getByRole("searchbox",{name:"商品検索"});
  await input.fill("くつした");
  await expect(page.getByText("靴下",{exact:true}).filter({visible:true})).toBeVisible({timeout:35000});await finishFrames();
  expect(await count()).toBe(1);
  await page.getByText("靴下",{exact:true}).filter({visible:true}).click();
  const afterPicker=await count();
  await b("設定").click();await b("売上").click();await expect(page.getByRole("main",{name:"売上"})).toBeVisible();
  expect(await count()).toBe(afterPicker);
  await auditFrames();await b("商品").click();await expect(page.getByText("10,000件の商品",{exact:true})).toBeVisible();await finishFrames();
  expect(await count()).toBe(afterPicker+1);
  const afterProducts=await count();
  await b("バーコード").click();await b("印刷する商品を選ぶ").click();
  const print=page.getByRole("dialog",{name:"印刷する商品"});
  await expect(print.getByText("全10,000商品",{exact:true})).toBeVisible();
  // Product and print screens share the same authorized catalog while adjacent.
  expect(await count()).toBe(afterProducts);
  await print.getByRole("button",{name:"戻る",exact:true}).click();
  await expect(print).toHaveCount(0);
  await b("商品").click();
  await expect(page.getByText("10,000件の商品",{exact:true})).toBeVisible();
  await auditFrames();
  // A raw synthetic write does not send a Dexie notification. Leaving the
  // catalog and re-entering must acquire a fresh authorized observation.
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos");
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction("products","readwrite");
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      tx.objectStore("products").put({id:"P0000000000010001",productNumber:10001,name:"追加合成",price:200,stock:5,taxRate:0,category:"雑貨",createdAt:10001,updatedAt:10001});
    };
  }));
  // Direct writes from an unrelated IndexedDB connection are not Dexie
  // mutation broadcasts. Use normal pull/return navigation to detect them,
  // and assert the prepared read still never has an empty interim render.
  await b("売上").click();await expect(page.getByRole("main",{name:"売上"})).toBeVisible();
  await b("商品").click();await expect(page.getByText("10,001件の商品",{exact:true})).toBeVisible();
  await finishFrames();
  console.log("catalog audit",JSON.stringify({noFullReadFor:["register","settings","sales"],firstPickerCatalogReads:afterPicker,productTabCatalogReads:afterProducts,printReads:await count()}));
});

test("共有大規模一覧の同期・タブ・権限変更は準備済みの同一スコープだけを描画する",async({page,context},info)=>{
  test.setTimeout(150000);
  const store={id:crypto.randomUUID(),name:"合成共有店",role:"owner"};
  const at=Date.now(), rows=Array.from({length:10001},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:i===10000?"更新対象の合成商品":"合成商品"+(i+1),productNumber:i+1,price:100,stock:3,taxRate:0,category:"",createdAt:at+i,updatedAt:at+i}));
  const origin=new URL(info.project.use.baseURL!).origin;
  const cors={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));
    Object.defineProperty(navigator,"standalone",{value:true});
    const counters={catalog:0};
    Object.defineProperty(window,"catalogAudit",{value:counters});
    for(const key of ["openCursor","getAll"] as const){
      const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
      Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
        if(this.objectStore.name==="products"&&this.name==="updatedAt")counters.catalog++;
        return original.apply(this,args);
      }});
    }
  },store.id);
  let reads=0,version=1,gate:Promise<void>|undefined,release=()=>{},role="owner";
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const {action}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers:cors,json:{owner:role==="owner",name:"合成利用者",stores:[{...store,role}],members:[],invitations:[]}});
    if(action==="read"){
      reads++;await gate;
      return route.fulfill({headers:cors,json:{version,role,data:{products:role==="owner"?rows:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
    }
    throw Error("unexpected synthetic action "+action);
  });
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  const count=()=>page.evaluate(()=>(window as unknown as {catalogAudit:{catalog:number}}).catalogAudit.catalog);
  await page.goto("/");
  await expect(b("商品")).toBeEnabled({timeout:60000});
  await expect(b("商品一覧から追加")).toBeEnabled({timeout:60000});
  const before=await count();
  await b("商品").click();
  await expect(page.getByText("10,001件の商品",{exact:true}).filter({visible:true})).toBeVisible({timeout:45000});
  expect(await count()).toBe(before+1);
  await expect(page.getByText("更新対象の合成商品",{exact:true}).filter({visible:true})).toBeVisible();
  // Observe every painted frame through a blocked same-scope refresh and
  // the committed changed row. Any intermediate "empty" is a regression.
  await page.evaluate(()=>{
    const state={active:true,frames:0,blank:0,overlap:0};
    (window as unknown as {sharedCatalogAudit:typeof state}).sharedCatalogAudit=state;
    function sample(){if(!state.active)return;state.frames++;
      if(!document.querySelector(".product-list-layout")||document.querySelector(".catalog-preparing"))state.blank++;
      if(document.querySelectorAll(".loading-overlay[data-loading]").length>1)state.overlap++;
      requestAnimationFrame(sample);
    }requestAnimationFrame(sample);
  });
  const previous=reads;
  gate=new Promise<void>(r=>release=r);
  rows[10000]={...rows[10000],name:"反映された合成商品",updatedAt:at+20000};
  version++;
  try{
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await expect.poll(()=>reads).toBeGreaterThan(previous);
    await page.waitForTimeout(450);
    await expect(page.getByText("更新対象の合成商品",{exact:true})).toBeVisible();
  }finally{release();gate=undefined;}
  await expect(page.getByText("反映された合成商品",{exact:true})).toBeVisible({timeout:60000});
  const audit=await page.evaluate(()=>{const state=(window as unknown as {sharedCatalogAudit:{active:boolean;frames:number;blank:number;overlap:number}}).sharedCatalogAudit;state.active=false;return state;});
  expect(audit.frames).toBeGreaterThan(5);
  expect(audit.blank).toBe(0);
  expect(audit.overlap).toBe(0);
  const after=await count();
  await b("バーコード").click();await expect(b("印刷する商品を選ぶ")).toBeVisible();
  await b("商品").click();await expect(page.getByText("反映された合成商品",{exact:true})).toBeVisible();
  expect(await count()).toBe(after);
  // Role revocation is not a background cache refresh: old rows must be
  // removed as soon as the new authorization is observed.
  role="cashier";version++;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect(b("商品")).toBeDisabled({timeout:30000});
  await expect(page.getByText("反映された合成商品",{exact:true})).toHaveCount(0);
  console.log("shared catalog audit",JSON.stringify({before,after,...audit}));
});
