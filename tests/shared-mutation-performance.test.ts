import "fake-indexeddb/auto";
import {it,expect,vi,afterEach} from "vitest";
import {openShopDatabase, type Product} from "../lib/db";
import {applyImageRows,applyProofRows,reconcileFullRows} from "../lib/shared-assets";
import {imageSha256,publishConfirmedProduct,publishConfirmedPayment,publishConfirmedTransaction} from "../lib/shared-confirmed-mutation";
import {stageCheckout,rejectCheckout,type SharedCache,type SharedSync} from "../lib/shared-offline";
import {performance} from "node:perf_hooks";

type Db=ReturnType<typeof openShopDatabase>;
const opened:Db[]=[];
const id=(index:number)=>"P"+index.toString(16).padStart(16,"0").toUpperCase();
const shop={id:"shop",name:"合成店舗",role:"owner" as const};
const snapshot:SharedSync={id:"snapshot",shop,tokenHash:"hash",version:1,cursor:"original-cursor",revision:"original",indexedImages:true};
const grant={actor:"actor",issuedAt:10,expiresAt:1000,proofs:{}};
const cache:SharedCache={id:"catalog",shop,tokenHash:"hash",receivedAt:20,grant,indexedProofs:true};
const product:Product={id:id(1),name:"合成商品",category:"",taxRate:10,price:100,stock:2,createdAt:1,updatedAt:1,productNumber:1};
const scope={store:shop.id,tokenHash:"hash",role:"owner",current:()=>true};
async function fixture():Promise<Db>{
  const database=openShopDatabase("synthetic-"+crypto.randomUUID(),"test");
  opened.push(database);await database.open();
  await database.sharedSync.put(snapshot);await database.sharedCache.put(cache);
  return database;
}
afterEach(async()=>{await Promise.all(opened.splice(0).map(database=>database.delete()));});
const jpeg="data:image/jpeg;base64,AAECAwQ="; // synthetic bytes; not a production picture

for(const count of [100,10000,100000])it(`差分1件は ${count} 件の画像参照と署名を読まず、変更行だけ書き込む`,async()=>{
  const database=await fixture();
  for(let i=1;i<=count;i+=500){
    const indices=Array.from({length:Math.min(500,count-i+1)},(_,j)=>id(i+j));
    await database.sharedImageRefs.bulkPut(indices.map(id=>({id,createdAt:1,updatedAt:1,pending:0})));
    await database.sharedProofs.bulkPut(indices.map(id=>({id,proof:"synthetic-proof"})));
  }
  const refReads=vi.spyOn(database.sharedImageRefs,"bulkGet");
  const refAll=vi.spyOn(database.sharedImageRefs,"toArray");
  const refWrites=vi.spyOn(database.sharedImageRefs,"bulkPut");
  const proofWrites=vi.spyOn(database.sharedProofs,"bulkPut");
  const imageAll=vi.spyOn(database.productImages,"toArray");
  const before=performance.now();
  await database.transaction("rw",database.tables,async()=>{
    await applyImageRows(database,snapshot,[{id:id(1),createdAt:1,updatedAt:2}],true,true,[]);
    await applyProofRows(database,cache,{...grant,proofs:{[id(1)]:"changed-proof"}},false,[]);
  });
  const elapsed=performance.now()-before;
  expect(refReads).toHaveBeenCalledTimes(1);expect(refReads.mock.calls[0][0]).toHaveLength(1);
  expect(refAll).not.toHaveBeenCalled();expect(imageAll).not.toHaveBeenCalled();
  expect(refWrites.mock.calls[0][0]).toHaveLength(1);expect(proofWrites.mock.calls[0][0]).toHaveLength(1);
  expect(await database.sharedProofs.count()).toBe(count);
  expect(await database.sharedImageRefs.count()).toBe(count);
  expect((await database.sharedImageRefs.get(id(1)))?.pending).toBe(1);
  expect((await database.sharedProofs.get(id(count)))?.proof).toBe("synthetic-proof");
  console.info(`316 synthetic IndexedDB ${count}: 1 ref lookup, 1 ref write, 1 proof write, no full reads, ${elapsed.toFixed(1)} ms (fake-indexeddb only)`);
},120000);

it("正規化前の旧スナップショットの画像はバイナリ全件取得なしに移行し、認可変更で全消去する",async()=>{
  const database=await fixture();
  const legacy={...snapshot,indexedImages:undefined,imageRefs:[{id:id(1),createdAt:1,updatedAt:1}],pendingImageIds:[]};
  await database.productImages.put({...legacy.imageRefs[0],src:jpeg});
  const old=vi.spyOn(database.productImages,"toArray");
  await database.transaction("rw",database.tables,()=>applyImageRows(database,legacy,legacy.imageRefs,false,true,[]));
  expect(old).not.toHaveBeenCalled();
  expect(await database.productImages.get(id(1))).toMatchObject({src:jpeg});
  expect(await database.sharedImageRefs.get(id(1))).toMatchObject({pending:0});
  await database.transaction("rw",database.tables,()=>applyImageRows(database,snapshot,legacy.imageRefs,false,false,[]));
  expect(await database.productImages.get(id(1))).toBeUndefined();
  expect(await database.sharedImageRefs.get(id(1))).toMatchObject({pending:1});
});
it("署名更新時に旧期限の証明を混ぜず、画像索引は保持する",async()=>{
  const database=await fixture();
  await database.sharedProofs.bulkPut([{id:id(1),proof:"old"},{id:id(2),proof:"old-other"}]);
  await database.sharedImageRefs.put({id:id(2),createdAt:1,updatedAt:1,pending:0});
  await database.transaction("rw",database.tables,async()=>{
    const result=await applyProofRows(database,cache,{...grant,issuedAt:30,proofs:{[id(1)]:"new"}},true,[]);
    expect(result.proofs).toEqual({});
  });
  expect(await database.sharedProofs.toArray()).toEqual([{id:id(1),proof:"new"}]);
  expect(await database.sharedImageRefs.count()).toBe(1);
});
it("自己アップロードを正規のSHAとバージョンで同時保存し、差分でも再取得しない",async()=>{
  const database=await fixture();
  await database.products.put(product);
  await database.sharedProofs.put({id:product.id,proof:"proof"});
  await database.sharedProofs.put({id:id(2),proof:"other"});
  const canonical={...product,price:200,updatedAt:2};
  const image={id:product.id,createdAt:2,updatedAt:2,sha256:await imageSha256(jpeg)};
  const finish=vi.fn(async()=>{});
  expect(await publishConfirmedProduct(database,{product:canonical,image,version:2},canonical,jpeg,scope,finish)).toBe(true);
  expect(finish).toHaveBeenCalledOnce();
  expect(await database.products.get(product.id)).toEqual(canonical);
  expect(await database.sharedProofs.get(product.id)).toBeUndefined();
  expect(await database.sharedProofs.get(id(2))).toMatchObject({proof:"other"});
  expect(await database.productImages.get(product.id)).toMatchObject({src:jpeg,updatedAt:2});
  expect(await database.sharedImageRefs.get(product.id)).toMatchObject({pending:0});
  const after=await database.sharedSync.get("snapshot");
  expect(after?.version).toBe(1);expect(after?.cursor).toBe("original-cursor");
  await database.transaction("rw",database.tables,()=>applyImageRows(database,after,[image],true,true,[]));
  expect(await database.sharedImageRefs.get(product.id)).toMatchObject({pending:0});
});
it("画像の未変更・削除を区別し、不一致のSHAと別権限は公開しない",async()=>{
  const database=await fixture();
  await database.products.put(product);
  await database.productImages.put({id:product.id,createdAt:1,updatedAt:1,src:jpeg});
  await database.sharedImageRefs.put({id:product.id,createdAt:1,updatedAt:1,pending:0});
  const canonical={...product,updatedAt:2};
  const metadata={id:product.id,createdAt:1,updatedAt:1,sha256:await imageSha256(jpeg)};
  const put=vi.spyOn(database.productImages,"put");
  const finish=vi.fn(async()=>{});
  expect(await publishConfirmedProduct(database,{product:canonical,image:{...metadata,sha256:"a".repeat(64)},version:2},canonical,jpeg,scope,finish)).toBe(false);
  expect(finish).not.toHaveBeenCalled();
  expect(await publishConfirmedProduct(database,{product:canonical,image:metadata,version:2},canonical,undefined,scope,finish)).toBe(true);
  expect(put).not.toHaveBeenCalled();
  expect(await database.productImages.get(product.id)).toMatchObject({src:jpeg});
  await expect(publishConfirmedProduct(database,{product:canonical,image:null,version:2},canonical,"",{...scope,current:()=>false},finish)).rejects.toThrow();
  expect(await database.productImages.get(product.id)).toMatchObject({src:jpeg});
  expect(await publishConfirmedProduct(database,{product:canonical,image:null,version:2},canonical,"",scope,finish)).toBe(true);
  expect(await database.productImages.get(product.id)).toBeUndefined();
  expect(await database.sharedImageRefs.get(product.id)).toBeUndefined();
});
it("決済QRの確定済みハッシュを照合し、自分の画像を再利用する",async()=>{
  const database=await fixture();
  const qr={id:"PayPay",name:"合成名称",src:jpeg,createdAt:1,updatedAt:2};
  const {src:_,...metadata}=qr;void _;
  const finish=vi.fn(async()=>{});
  expect(await publishConfirmedPayment(database,{paymentQr:metadata,version:2,sourceSha256:"b".repeat(64)},qr,qr.id,scope,finish)).toBe(false);
  expect(finish).not.toHaveBeenCalled();
  expect(await publishConfirmedPayment(database,{paymentQr:metadata,version:2,sourceSha256:await imageSha256(jpeg)},qr,qr.id,scope,finish)).toBe(true);
  expect(await database.paymentQrs.get(qr.id)).toEqual(qr);
  expect((await database.sharedSync.get("snapshot"))?.cursor).toBe(snapshot.cursor);
});
it("会計確定対象行を公開し、レジのみ権限に売上や原価を保存しない",async()=>{
  const database=await fixture();
  const sales=[{id:"sale",createdAt:2,updatedAt:2,paid:100,total:100,discount:0,method:"現金",void:false}];
  const products=[{...product,stock:1,updatedAt:3,cost:1,memo:"private"}];
  const result={version:2,products,sales,saleItems:[],cashSessions:[],cashMovements:[]};
  const cashier={...scope,role:"cashier"};
  await database.sharedSync.put({...snapshot,shop:{...shop,role:"cashier"}});
  await database.sharedCache.delete("catalog");
  expect(await database.transaction("rw",database.tables,()=>publishConfirmedTransaction(database,result,cashier))).toBe(false);
  expect(await database.sales.count()).toBe(0);
  expect(await database.transaction("rw",database.tables,()=>publishConfirmedTransaction(database,{...result,sales:[]},cashier))).toBe(true);
  expect(await database.products.get(product.id)).not.toHaveProperty("cost");
  expect(await database.products.get(product.id)).not.toHaveProperty("memo");
  expect(await database.sales.count()).toBe(0);
  expect((await database.sharedSync.get("snapshot"))?.cursor).toBe(snapshot.cursor);
});

it("先に新しい確定応答が公開されたら古い別操作の応答を適用しない（カーソルは進めない）",async()=>{
  const database=await fixture();await database.products.put(product);
  const newer={...product,updatedAt:50,price:500};
  expect(await publishConfirmedProduct(database,{product:newer,image:null,version:5},newer,undefined,scope,async()=>{})).toBe(true);
  const oldQr={id:"PayPay",name:"古い応答",createdAt:1,updatedAt:10,src:jpeg};
  const {src:_,...metadata}=oldQr;void _;
  expect(await publishConfirmedPayment(database,{paymentQr:metadata,version:4,sourceSha256:await imageSha256(jpeg)},oldQr,oldQr.id,scope,async()=>{})).toBe(false);
  expect(await database.paymentQrs.count()).toBe(0);
  expect(await database.sharedSync.get("snapshot")).toMatchObject({version:1,mutationVersion:5,cursor:"original-cursor"});
});

it("旧画像参照にハッシュがなく同じ時刻でも、明示アップロードの照合済みバイトを採用する",async()=>{
  const database=await fixture();await database.products.put(product);
  await database.productImages.put({id:product.id,createdAt:1,updatedAt:1,src:"data:image/jpeg;base64,AQ=="});
  await database.sharedImageRefs.put({id:product.id,createdAt:1,updatedAt:1,pending:0});
  const image={id:product.id,createdAt:1,updatedAt:1,sha256:await imageSha256(jpeg)};
  expect(await publishConfirmedProduct(database,{product,image,version:2},product,jpeg,scope,async()=>{})).toBe(true);
  expect(await database.productImages.get(product.id)).toMatchObject({src:jpeg});
  expect(await database.sharedImageRefs.get(product.id)).toMatchObject({sha256:image.sha256,pending:0});
});


it("同一認可の全件スナップショットは10,000件の同一商品/署名を書き直さず変更・消失・ユニーク番号交換だけ反映する",async()=>{
  const database=await fixture();
  const rows=Array.from({length:10000},(_,i)=>({...product,id:id(i+1),name:"商品"+i,productNumber:i+1}));
  await database.products.bulkPut(rows);
  await database.sharedProofs.bulkPut(rows.map(row=>({id:row.id,proof:"old-proof"})));
  const first={...rows[0],productNumber:2,price:200},second={...rows[1],productNumber:1};
  const authoritative=[first,second,...rows.slice(2,-1)];
  const before=vi.spyOn(database.products,"bulkPut"),proofWrites=vi.spyOn(database.sharedProofs,"bulkPut");
  const deletes=vi.spyOn(database.products,"bulkDelete"),proofDeletes=vi.spyOn(database.sharedProofs,"bulkDelete");
  await database.transaction("rw",database.tables,async()=>{
    await reconcileFullRows(database.products,authoritative);
    await applyProofRows(database,cache,{...grant,issuedAt:30,expiresAt:2000,proofs:Object.fromEntries(authoritative.map(row=>[row.id,row.id===first.id?"new-proof":"old-proof"]))},true,[],undefined,undefined,true);
  });
  expect(before.mock.calls.flatMap(call=>call[0]).map(row=>row.id)).toEqual([first.id,second.id]);
  expect(proofWrites.mock.calls.flatMap(call=>call[0]).map(row=>row.id)).toEqual([first.id]);
  expect(deletes.mock.calls.flatMap(call=>call[0])).toEqual([rows.at(-1)!.id,first.id,second.id]);
  expect(proofDeletes.mock.calls.flatMap(call=>call[0])).toEqual([rows.at(-1)!.id]);
  expect(await database.products.count()).toBe(9999);
  expect(await database.products.get(first.id)).toEqual(first);
  expect(await database.products.get(second.id)).toEqual(second);
  expect(await database.sharedProofs.count()).toBe(9999);
  expect(await database.sharedProofs.get(first.id)).toEqual({id:first.id,proof:"new-proof"});
},120000);

it("異なる署名actorへの全件更新は同一文字列でも旧キャッシュを再利用しない",async()=>{
  const database=await fixture();
  await database.sharedProofs.put({id:product.id,proof:"same-string"});
  const clear=vi.spyOn(database.sharedProofs,"clear"),put=vi.spyOn(database.sharedProofs,"bulkPut");
  await database.transaction("rw",database.tables,()=>applyProofRows(database,cache,{actor:"different",issuedAt:50,expiresAt:2000,proofs:{[product.id]:"same-string"}},true,[],undefined,undefined,true));
  expect(clear).toHaveBeenCalledOnce();expect(put).toHaveBeenCalledOnce();
});


it("未同期会計の永続化・在庫減算・確定中カート削除は原子的で、他actor・role・保留カートを保持する",async()=>{
  const database=await fixture();
  const now=Date.now(),activeCache={...cache,receivedAt:now,grant:{...grant,issuedAt:now,expiresAt:now+60000,proofs:{}}};
  await database.sharedCache.put(activeCache);
  await database.products.put(product);await database.sharedProofs.put({id:product.id,proof:"synthetic-proof"});
  const payload={id:"synthetic-checkout",method:"現金",cashPayment:true,paid:100,discount:0,lines:[{id:product.id,price:product.price,taxRate:product.taxRate,quantity:1}]};
  const scope="actor:"+grant.actor+":owner",key="active:"+scope;
  const active={id:key,scope,checkoutId:payload.id,status:"committing" as const,createdAt:now,updatedAt:now,revision:"rev",cart:[{p:product,q:1}],discount:"0",payment:{paid:100,method:"現金",cashPayment:true}};
  const sameIdOtherActor={...active,id:"active:actor:other:owner",scope:"actor:other:owner"};
  const sameIdOtherRole={...active,id:"active:actor:"+grant.actor+":cashier",scope:"actor:"+grant.actor+":cashier"};
  const held={...active,id:"held:"+payload.id,status:"held" as const};
  await database.cartDrafts.bulkPut([active,sameIdOtherActor,sameIdOtherRole,held]);
  const first=await stageCheckout(database,activeCache,payload,true);
  expect(first.created).toBe(true);
  expect(await database.pendingSales.get(payload.id)).toMatchObject({deferred:true,payload});
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  expect(await database.cartDrafts.get(key)).toBeUndefined();
  expect(await database.cartDrafts.count()).toBe(3);
  database.close();await database.open();
  expect((await stageCheckout(database,activeCache,payload,true)).created).toBe(false);
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  expect(await database.cartDrafts.count()).toBe(3);
  // A legacy interrupted deferred stage may have retained its committing
  // draft; confirm the exact same ID, never debit stock a second time.
  await database.cartDrafts.put(active);
  await stageCheckout(database,activeCache,payload,true);
  expect(await database.cartDrafts.get(key)).toBeUndefined();
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  // Strict online staging keeps the committing draft until actual outcome.
  const online={...payload,id:"online-strict"};
  await database.cartDrafts.put({...active,checkoutId:online.id});
  const strict=await stageCheckout(database,activeCache,online,false);
  expect(await database.cartDrafts.get(key)).toMatchObject({checkoutId:online.id,status:"committing"});
  await rejectCheckout(database,strict.entry);
  expect(await database.pendingSales.get(online.id)).toBeUndefined();
  expect(await database.cartDrafts.get(key)).toMatchObject({checkoutId:online.id,status:"committing"});
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  // A failure while removing the deferred cart rolls back both writes.
  const failed={...payload,id:"failed-local-commit"};
  await database.cartDrafts.put({...active,checkoutId:failed.id});
  const remove=database.cartDrafts.delete.bind(database.cartDrafts);
  const fault=vi.spyOn(database.cartDrafts,"delete").mockImplementation(id=>remove(id).then(()=>{throw Error("synthetic storage interruption");}));
  await expect(stageCheckout(database,activeCache,failed,true)).rejects.toThrow("synthetic");
  fault.mockRestore();
  expect(await database.pendingSales.get(failed.id)).toBeUndefined();
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  expect(await database.cartDrafts.get(key)).toMatchObject({checkoutId:failed.id,status:"committing"});
  expect(await database.cartDrafts.get(sameIdOtherActor.id)).toBeDefined();
  expect(await database.cartDrafts.get(sameIdOtherRole.id)).toBeDefined();
  expect(await database.cartDrafts.get(held.id)).toBeDefined();
});


it("未同期カートの支払明細が一致しても割引・メモの異なる保留入力は削除しない",async()=>{
  const database=await fixture(),now=Date.now();
  const activeCache={...cache,receivedAt:now,grant:{...grant,issuedAt:now,expiresAt:now+60000,proofs:{}}};
  await database.sharedCache.put(activeCache);await database.products.put(product);
  await database.sharedProofs.put({id:product.id,proof:"synthetic-proof"});
  const scope="actor:"+grant.actor+":owner",key="active:"+scope;
  const draft={id:key,scope,checkoutId:"different-values",status:"committing" as const,createdAt:now,updatedAt:now,revision:"rev",cart:[{p:product,q:1}],discount:"10",notes:{memo:"draft memo"},payment:{paid:100,method:"現金",cashPayment:true}};
  await database.cartDrafts.put(draft);
  const payload={id:draft.checkoutId,method:"現金",cashPayment:true,paid:100,discount:0,memo:"other memo",lines:[{id:product.id,price:product.price,taxRate:product.taxRate,quantity:1}]};
  await stageCheckout(database,activeCache,payload,true);
  expect(await database.cartDrafts.get(key)).toMatchObject(draft);
  expect(await database.pendingSales.get(payload.id)).toMatchObject({deferred:true,payload});
  // Discount now matches but note alone is different; the same-ID recovery
  // still cannot delete that draft. Exact matching notes allow cleanup.
  await database.cartDrafts.put({...draft,discount:"0"});
  await stageCheckout(database,activeCache,payload,true);
  expect(await database.cartDrafts.get(key)).toBeDefined();
  await database.cartDrafts.put({...draft,discount:"0",notes:{memo:"other memo"}});
  await stageCheckout(database,activeCache,payload,true);
  expect(await database.cartDrafts.get(key)).toBeUndefined();
  expect((await database.products.get(product.id))?.stock).toBe(product.stock!-1);
  // The reported offline failure is a zero-yen checkout after a full discount.
  // Normalized blank memo must not prevent atomic finalization of that cart.
  const free={...payload,id:"free",discount:product.price,paid:0,memo:undefined,discountReason:"値引き"};
  await database.cartDrafts.put({...draft,checkoutId:free.id,discount:String(product.price),notes:{memo:" ",discountReason:"値引き"},payment:{paid:0,method:"現金",cashPayment:true}});
  await stageCheckout(database,activeCache,free,true);
  expect(await database.cartDrafts.get(key)).toBeUndefined();
  expect(await database.pendingSales.get(free.id)).toMatchObject({deferred:true,payload:free});
  expect((await database.products.get(product.id))?.stock).toBe(0);
});
