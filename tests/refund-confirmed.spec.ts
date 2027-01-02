import {test,expect} from "@playwright/test";

for(const mode of ["canonical","signed","lost","cache-abort"] as const)test(`共有返品確定後の端末反映は一度だけ完了する (${mode})`,async({page,context})=>{
  if(mode==="cache-abort")test.setTimeout(90000);
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"};
  const now=Date.now(),signed=mode==="signed",quantity=signed?2:1;
  let version=1, attempts=0, refundId="";
  const product={id:"P0123456789ABCDEF",name:"合成商品",price:100,taxRate:10,stock:2,category:"",createdAt:now,updatedAt:now,productNumber:1};
  const sale={id:"sale-refund-confirmed",createdAt:now,updatedAt:now,method:signed?"クレジットカード":"現金",paid:quantity*100,total:quantity*100,discount:0,void:false,refunds:[] as Record<string,unknown>[]};
  const item={id:"line-refund-confirmed",saleId:sale.id,productId:product.id,name:product.name,taxRate:10,price:100,quantity,net:quantity*100,tracked:true,createdAt:now,updatedAt:now};
  const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"};
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));
    const trace={enabled:false,abort:false,next:0,writes:[] as {id:number;store:string}[]};
    Object.defineProperty(window,"refundTrace",{value:trace});
    const ids=new WeakMap<IDBTransaction,number>();
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if(trace.enabled&&["products","sales","saleItems","reportLedger","reportTotals","sharedSync"].includes(this.name)){
        let id=ids.get(this.transaction);if(id===undefined){id=++trace.next;ids.set(this.transaction,id);}
        trace.writes.push({id,store:this.name});
        if(trace.abort&&this.name==="sales"){
          trace.abort=false;this.transaction.abort();
        }
      }
      return put.call(this,value,key);
    };
  },store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers});return;}
    const {action,payload}=route.request().postDataJSON();
    const rows={products:[product],sales:[sale],saleItems:[item],cashSessions:[],cashMovements:[]};
    let json:unknown={};
    if(action==="account")json={owner:true,refundSignatures:true,stores:[store],members:[],invitations:[]};
    if(action==="read")json={role:"owner",version,data:{...rows,categories:[],productImages:[],paymentQrs:[]}};
    if(action==="returnProducts"){
      attempts++;expect(attempts).toBe(1);refundId=payload.request.id;
      expect(Boolean(payload.signature)).toBe(signed);
      sale.updatedAt=now+1;product.updatedAt=now+1;product.stock+=1;version++;
      sale.refunds.push({...payload.request,createdAt:now+1,...(signed?{signed:true}:{})});
      if(mode==="lost"){await route.fulfill({status:503,json:{error:"timeout"},headers});return;}
      json={version,...rows};
      if(mode==="cache-abort")await page.evaluate(()=>{(window as unknown as {refundTrace:{abort:boolean}}).refundTrace.abort=true;});
    }
    await route.fulfill({json,headers});
  });
  await context.route("https://neglegere.com/pos-refund-sign",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<meta charset="utf-8"><button id="sign">サインを使用する</button><script>
      const session=new URLSearchParams(location.hash.slice(1)).get("session");parent.postMessage({type:"pos-refund-sign:ready",version:1,session},"*");
      document.getElementById("sign").onclick=()=>{const c=document.createElement("canvas");c.width=64;c.height=32;c.getContext("2d").fillRect(5,5,15,4);c.toBlob(image=>parent.postMessage({type:"pos-refund-sign:result",version:1,session,image},"*"),"image/png");};
    </script>`}));
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.name));
  await page.setViewportSize({width:375,height:667});await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(btn("売上")).toBeEnabled();await btn("売上").click();
  await expect(page.getByText("10％",{exact:true})).toBeVisible();
  await page.locator("summary").filter({hasText:"¥"+quantity*100}).click();
  await btn("商品を返品").click();await btn("合成商品の返品数量を増やす").click();await btn("返品内容を確認").click();
  if(signed){await btn("受領サインを追加").click();await page.frameLocator('iframe[title="Neglegere 署名エディター"]').locator("#sign").click();await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();}
  await page.evaluate(()=>{(window as unknown as {refundTrace:{enabled:boolean}}).refundTrace.enabled=true;});
  await btn("¥100の返品を確定").click();
  await expect(page.getByText("返品を登録しました",{exact:true})).toBeVisible(mode==="cache-abort"?{timeout:20000}:undefined);
  await expect(page.getByText("返金 ¥100")).toBeVisible();
  await expect(page.getByText("操作を完了できませんでした",{exact:true})).toHaveCount(0);
  expect(attempts).toBe(1);expect(errors).toEqual([]);
  const trace=await page.evaluate(()=>(window as unknown as {refundTrace:{writes:{id:number;store:string}[]}}).refundTrace.writes);
  if(mode==="canonical"||mode==="signed"){
    const first=trace.find(row=>row.store==="products")?.id;
    expect(first).toBeDefined();
    expect(trace.filter(row=>row.id===first).map(row=>row.store)).toEqual(expect.arrayContaining(["products","sales","saleItems","reportLedger","reportTotals","sharedSync"]));
  }
  await expect(page.getByText("10％",{exact:true})).toBeVisible();
  const stored=await page.evaluate(({store,saleId,productId})=>new Promise<{refunds:unknown[];stock:number;tax:number;signatureCount:number}>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos-remote-"+store);
    open.onerror=()=>reject(open.error);open.onsuccess=()=>{
      const database=open.result;const tx=database.transaction(["sales","products","reportTotals","refundSignatures"],"readonly");
      const s=tx.objectStore("sales").get(saleId),p=tx.objectStore("products").get(productId),t=tx.objectStore("reportTotals").get("global"),sig=tx.objectStore("refundSignatures").count();
      tx.oncomplete=()=>{try{resolve({refunds:s.result.refunds,stock:p.result.stock,tax:t.result?.tax?.[10]??-1,signatureCount:sig.result});}catch(error){reject(error);}finally{database.close();}};
      tx.onerror=()=>reject(tx.error);
    };
  }),{store:store.id,saleId:sale.id,productId:product.id});
  expect(stored).toMatchObject({refunds:[{id:refundId,lines:[{itemId:item.id,quantity:1,net:100}]}],stock:3,tax:(quantity-1)*100,signatureCount:0});
});
