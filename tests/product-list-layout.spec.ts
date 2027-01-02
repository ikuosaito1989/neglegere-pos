import {expect,test} from "@playwright/test";
const items=[
  {id:"P0000000000000001",productNumber:10039,name:"丸美屋 海苔と乾燥卵黄のふりかけ 2.5g",price:150,stock:12,category:"食品",taxRate:8,scanCode:"4902820112511"},
  {id:"P0000000000000002",productNumber:10038,name:"コカ・コーラ ゼロシュガー 1.5L",price:200,stock:0,category:"飲料",taxRate:8,scanCode:"4902102084185"},
  {id:"P0000000000000003",productNumber:10029,name:"星のカービィ ぬいぐるみ",price:1480,stock:3,category:"",taxRate:10,scanCode:"4900000000009"},
  {id:"P0000000000000004",productNumber:10020,name:"手作りクッキー",price:380,stock:null,category:"食品",taxRate:0,scanCode:null},
  {id:"P0000000000000005",productNumber:10019,name:"お楽しみセット",price:500,stock:5,category:"",taxRate:0,scanCode:null},
  {id:"P0000000000000006",productNumber:Number.MAX_SAFE_INTEGER,name:"最大番号と高額商品の長いタイトル確認",price:99999999,stock:999999,category:"分類名が非常に長い場合もバーコードを確認できる商品カテゴリー",taxRate:10,scanCode:"4900000000016"},
  {id:"P0000000000000007",productNumber:undefined,name:"番号未割当の既存商品",price:100,stock:null,category:"",taxRate:0,scanCode:null},
];
for(const [width,height] of [[320,568],[375,667]]){
  test("商品一覧は入力済みの情報だけ自然に詰める "+width,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
    await page.goto("/");
    await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeEnabled({timeout:20000});
    await page.evaluate(items=>new Promise<void>((resolve,reject)=>{
      const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction(["products","productImages","categories"],"readwrite"),now=Date.now();
        for(const [i,item] of items.entries()){
          tx.objectStore("products").put({...item,createdAt:now-i,updatedAt:now-i});
          if(i<4){
            const canvas=document.createElement("canvas");canvas.width=canvas.height=80;
            const ctx=canvas.getContext("2d")!;ctx.fillStyle=["#d8d2b3","#ddd0bd","#f0d7dc","#eed9bd"][i];ctx.fillRect(0,0,80,80);
            ctx.fillStyle="#996844";ctx.fillRect(24,24,32,32);
            tx.objectStore("productImages").put({id:item.id,createdAt:now,updatedAt:now,src:canvas.toDataURL("image/jpeg")});
          }
        }
        for(const name of [...new Set(items.map(p=>p.category).filter(Boolean))])tx.objectStore("categories").put({id:"category-"+name,name,createdAt:now,updatedAt:now});
        tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      };
    }),items);
    await page.reload();await page.getByRole("button",{name:"商品",exact:true}).click();
    const list=page.locator(".product-main-list .product-swipe-list");
    const rows=list.locator(".product-swipe-content");
    await expect(rows).toHaveCount(7);
    await expect(rows.locator("img.thumb")).toHaveCount(4);
    await expect.poll(()=>rows.locator("img.thumb").evaluateAll(imgs=>imgs.every(img=>img instanceof HTMLImageElement&&img.complete&&img.naturalWidth>0))).toBe(true);
    const full=rows.nth(0),categoryOnly=rows.nth(3),barcodeOnly=rows.nth(2),sparse=rows.nth(4),extreme=rows.nth(5),legacy=rows.nth(6);
    await expect(full.locator(".product-row-title")).toHaveText(items[0].name);
    await expect(full.locator(".product-row-identity")).toContainText("No.10039");
    await expect(full.locator(".product-row-identity")).toContainText("在庫 12");
    await expect(full.locator(".product-row-tags")).toContainText("食品");
    await expect(full.locator(".product-row-tags")).toContainText("市販品バーコード");
    await expect(rows.nth(1).locator(".product-stock-status")).toHaveText("在庫なし");
    await expect(barcodeOnly.locator(".product-row-category")).toHaveCount(0);
    await expect(barcodeOnly.locator(".product-row-tags")).toHaveText("市販品バーコード");
    await expect(categoryOnly.locator(".product-row-tags")).toHaveText("食品");
    await expect(categoryOnly.locator(".product-row-identity")).toContainText("在庫管理なし");
    await expect(sparse.locator(".product-row-tags")).toHaveCount(0);
    await expect(sparse.locator("img.thumb")).toHaveCount(0);
    await expect(full.locator(".product-row-price small")).toHaveText("税込");
    await expect(sparse.locator(".product-row-price small")).toHaveCount(0);
    await expect(extreme.locator(".product-row-number")).toHaveText("No."+Number.MAX_SAFE_INTEGER);
    await expect(extreme.locator(".product-row-category")).toHaveAttribute("title",items[5].category);
    await expect(extreme.locator(".product-row-tags")).toContainText("市販品バーコード");
    await expect(extreme.locator(".product-row-price>span")).toHaveText("¥99,999,999");
    await expect(extreme.locator(".product-row-identity")).toContainText("在庫 999999");
    await expect(extreme.locator("img.thumb")).toHaveCount(0);
    await expect(legacy.locator(".product-row-number")).toHaveCount(0);
    await expect(legacy.locator(".product-row-tags")).toHaveCount(0);
    await expect(legacy.locator(".product-stock-status")).toHaveText("在庫管理なし");
    expect(await rows.evaluateAll(nodes=>{
      const rect=(e:Element)=>e.getBoundingClientRect();
      const heights=nodes.map(n=>rect(n).height);
      return {
        // At 320px the barcode-only title can also wrap to two lines:
        // compare every row with its own real content, not another item's name.
        compact:heights[0]>heights[4]+12&&nodes.every(n=>{
          const detail=n.querySelector(".product-row-detail")!;
          const style=getComputedStyle(detail),rowStyle=getComputedStyle(n);
          const blocks=[...detail.children];
          const content=blocks.reduce((sum,child)=>sum+rect(child).height,0)+Math.max(0,blocks.length-1)*parseFloat(style.rowGap);
          const chrome=parseFloat(rowStyle.paddingTop)+parseFloat(rowStyle.paddingBottom)+parseFloat(rowStyle.borderTopWidth)+parseFloat(rowStyle.borderBottomWidth);
          const expected=Math.max(parseFloat(rowStyle.minHeight),Math.max(...[...n.children].map(child=>rect(child).height))+chrome);
          return Math.abs(rect(detail).height-content)<=1&&Math.abs(rect(n).height-expected)<=1;
        }),
        fits:nodes.every(n=>{
          const detail=n.querySelector(".product-row-detail")!,title=n.querySelector(".product-row-title")!,price=n.querySelector(".product-row-price")!,photo=n.querySelector(".thumb")!;
          const a=rect(n),b=rect(detail),c=rect(title),d=rect(price),e=rect(photo);
          return a.height>=44&&a.left>=0&&a.right<=innerWidth+1&&b.left>=e.right-1&&b.right<=d.left+1&&c.height<=35&&detail.scrollWidth<=detail.clientWidth+1&&Math.abs((d.top+d.bottom)-(a.top+a.bottom))<=2&&Math.abs((e.top+e.bottom)-(a.top+a.bottom))<=2;
        }),
        priceAligned:nodes.every(n=>Math.abs(rect(n.querySelector(".product-row-price")!).right-rect(nodes[0].querySelector(".product-row-price")!).right)<=1),
      };
    })).toEqual({compact:true,fits:true,priceAligned:true});
    // Real list controls still enter the same product editor, not a mock.
    await extreme.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await expect(extreme).toBeInViewport();
    await page.screenshot({path:info.outputPath("compact-product-edge-"+width+".png")});
    await full.evaluate(el=>{
      const main=el.closest("main"),shop=main?.querySelector(".shop-bar");
      if(main&&shop)main.scrollTop+=el.getBoundingClientRect().top-shop.getBoundingClientRect().bottom-10;
      else el.scrollIntoView({block:"center",behavior:"instant"});
    });
    await expect(full).toBeInViewport();
    await page.screenshot({path:info.outputPath("compact-products-"+width+".png")});
    await full.click();
    await expect(page.getByLabel("商品名",{exact:true})).toHaveValue(items[0].name);
  });
}
