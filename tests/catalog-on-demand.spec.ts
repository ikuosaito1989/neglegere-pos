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
  await b("商品一覧から追加").click();
  const input=page.getByRole("searchbox",{name:"商品検索"});
  await input.fill("くつした");
  await expect(page.getByText("靴下",{exact:true})).toBeVisible({timeout:35000});
  expect(await count()).toBeGreaterThan(0);
  await page.getByText("靴下",{exact:true}).click();
  const afterPicker=await count();
  await b("設定").click();await b("売上").click();await expect(page.getByRole("main",{name:"売上"})).toBeVisible();
  expect(await count()).toBe(afterPicker);
  await b("商品").click();await expect(page.getByText("10,000件の商品",{exact:true})).toBeVisible();
  expect(await count()).toBeGreaterThan(afterPicker);
  const afterProducts=await count();
  await b("バーコード").click();await b("印刷する商品を選ぶ").click();
  const print=page.getByRole("dialog",{name:"印刷する商品"});
  await expect(print.getByText("全10,000商品",{exact:true})).toBeVisible();
  // Product and print screens share the same authorized catalog while adjacent.
  expect(await count()).toBeGreaterThanOrEqual(afterProducts);
  console.log("catalog audit",JSON.stringify({noFullReadFor:["register","settings","sales"],firstPickerCatalogReads:afterPicker,productTabCatalogReads:afterProducts,printReads:await count()}));
});
