import { expect, test, type Locator } from "@playwright/test";

test("返品履歴の在庫情報と署名閲覧・取消は各画面幅で独立した押せる行になる", async ({page}) => {
  test.setTimeout(90000);
  // The normal backup restoration entry point avoids test-only writes to live
  // databases; all transaction and signature data below are synthetic.
  const now=Date.now()-60000;
  const stamp={createdAt:now,updatedAt:now};
  const name="とても長いハンドメイドの商品名"+"詳細説明".repeat(14);
  const product={id:"P0000000000000329",name,price:100,taxRate:0,stock:2,category:"",...stamp};
  const saleId="sale-refund-layout-test";
  const item={id:"item-layout",saleId,productId:product.id,name,price:100,taxRate:0,quantity:3,net:300,tracked:true,...stamp};
  const lines=[{itemId:item.id,net:100,quantity:1}];
  const refunds=[
    {id:"refund-signed",createdAt:now+1000,restock:false,signed:true,lines},
    {id:"refund-cancelled",createdAt:now+2000,cancelledAt:now+3000,restock:true,signed:true,lines},
    {id:"refund-unsigned",createdAt:now+4000,restock:true,lines},
  ];
  const sale={id:saleId,...stamp,updatedAt:now+5000,total:300,paid:300,discount:0,void:false,method:"現金",refunds};
  const signature=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=64;canvas.height=32;
    const ctx=canvas.getContext("2d")!;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(1,1);ctx.lineTo(50,20);ctx.stroke();
    return canvas.toDataURL("image/png");
  });
  const data={format:"neglegere-pos",version:7,products:[product],sales:[sale],saleItems:[item],categories:[],productImages:[],settings:[],paymentQrs:[],cashSessions:[],cashMovements:[],refundSignatures:refunds.filter(r=>r.signed).map(r=>({saleId,refundId:r.id,signature}))};
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("設定").click();await btn("バックアップ").click();
  await page.getByLabel("ファイルから復元").setInputFiles({name:"refund-layout.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByText("復元しました")).toBeVisible();
  await btn("売上").click();
  await page.locator("summary").filter({hasText:"¥300"}).click();
  const entries=page.locator(".refund-history-entry");
  await expect(entries).toHaveCount(3);
  const sign=(entry:Locator)=>entry.getByRole("button",{name:"署名済み・受領サインを見る"});
  const cancel=(entry:Locator)=>entry.getByRole("button",{name:"返品を取り消す"});
  await expect(entries.nth(0).getByText("在庫の変更なし",{exact:true})).toBeVisible();
  await expect(entries.nth(1).getByText(/返品取消済み/)).toBeVisible();
  await expect(entries.nth(2).getByText("在庫に戻しました",{exact:true})).toBeVisible();
  await expect(sign(entries.nth(0))).toBeVisible();await expect(cancel(entries.nth(0))).toBeVisible();
  await expect(sign(entries.nth(1))).toBeVisible();await expect(cancel(entries.nth(1))).toHaveCount(0);
  await expect(sign(entries.nth(2))).toHaveCount(0);await expect(cancel(entries.nth(2))).toBeVisible();

  for(const viewport of [{width:320,height:568},{width:375,height:667},{width:390,height:844},{width:412,height:915},{width:768,height:1024},{width:667,height:375}]){
    await page.setViewportSize(viewport);
    for (const scheme of ["light","dark"] as const){
      await page.emulateMedia({colorScheme:scheme});
      await expect(page.locator("html")).toHaveAttribute("data-theme",scheme);
      const measure=async(entry:Locator)=>entry.evaluate(node=>{
        const row=node.getBoundingClientRect();
        const children=Array.from(node.children).map(child=>child.getBoundingClientRect());
        const actions=Array.from(node.querySelectorAll(".refund-history-actions>button")).map(el=>el.getBoundingClientRect());
        const inBounds=(box:DOMRect)=>box.left>=row.left-.5&&box.right<=row.right+.5;
        return {vertical:children.every((cur,i)=>i===0||cur.top-children[i-1].bottom>=7.5),
          contained:children.every(inBounds),
          buttons:actions.every((cur,i)=>inBounds(cur)&&cur.height>=44&&cur.width>=44&&(i===0||cur.top-actions[i-1].bottom>=11.5))};
      });
      for(const entry of await entries.all())expect(await measure(entry)).toEqual({vertical:true,contained:true,buttons:true});
      for(const button of [sign(entries.nth(0)),cancel(entries.nth(0)),sign(entries.nth(1)),cancel(entries.nth(2))]){
        // Explicitly scroll the actual page pane, as a user can, then check
        // the physical hit target. WebKit may otherwise leave an offscreen
        // item below the sticky tabs when using native scrollIntoView.
        await expect.poll(()=>button.evaluate(node=>{
          const r=node.getBoundingClientRect();
          const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          if(hit&&node.contains(hit))return true;
          const pane=document.querySelector<HTMLElement>("body > main");
          const target=(r.top+r.height/2)-window.innerHeight/2;
          if(document.documentElement.hasAttribute("data-ios-standalone")&&pane)pane.scrollTop+=target;
          else window.scrollBy(0,target);
          return false;
        }),{message:viewport.width+"×"+viewport.height+" "+scheme+" "+await button.textContent()}).toBe(true);
        await button.click({trial:true});
      }
    }
  }
  // Increased text size at the narrowest supported width.
  await page.setViewportSize({width:320,height:568});
  await page.addStyleTag({content:".refund-history-entry,.refund-history-actions>button{font-size:20px}.refund-history-entry small{font-size:16px}"});
  const first=entries.first();
  await expect.poll(()=>first.evaluate(node=>{
    const bounds=node.getBoundingClientRect();
    return Array.from(node.querySelectorAll(".refund-history-heading,.refund-history-date,.refund-history-amount,.refund-history-lines,.refund-history-stock,.refund-history-actions>button")).every(el=>{
      const r=el.getBoundingClientRect();return r.x>=bounds.x-.5&&r.right<=bounds.right+.5&&el.scrollWidth<=el.clientWidth+1;
    });
  })).toBe(true);
  await sign(first).click();
  await expect(page.getByAltText("記録された受領サイン")).toBeVisible();
  await page.getByRole("dialog",{name:"受領サイン"}).getByRole("button",{name:"閉じる",exact:true}).last().click();
  await cancel(first).click();
  const confirm=page.getByRole("dialog",{name:"確認"});
  await expect(confirm).toContainText("返品を取り消しますか");
  await confirm.getByRole("button",{name:"続ける",exact:true}).click();
  await expect(first.getByText(/返品取消済み/)).toBeVisible();
  await expect(cancel(first)).toHaveCount(0);
  // The signed record stays viewable even after a cancellation.
  await expect(sign(first)).toBeVisible();
});
