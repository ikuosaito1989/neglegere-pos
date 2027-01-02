import {test,expect,type Locator,type Page} from "@playwright/test";

async function drag(page:Page,front:Locator,commit:boolean){
  const heading=front.locator(".guide-paper h2").first();await heading.scrollIntoViewIfNeeded();
  const box=await front.boundingBox(),h=await heading.boundingBox();if(!box||!h)throw Error("missing current manual screen");
  const x=Math.max(38,box.x+35),y=h.y+h.height/2;
  const dx=commit?Math.min(190,box.width*.58):Math.min(110,box.width*.31);
  // Ensure the physical origin is actual, not a search field or nested control.
  const hit=await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('[data-back-retained-front]')),{x,y});
  expect(hit).toBe(true);
  const client=await page.context().newCDPSession(page);
  const base=Date.now()/1000-.2;
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:base,touchPoints:[{x,y}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+.02,touchPoints:[{x:x+18,y}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+.08,touchPoints:[{x:x+dx,y}]});
  return{dx,end:async()=>{await client.send("Input.dispatchTouchEvent",{type:commit?"touchEnd":"touchCancel",timestamp:base+.09,touchPoints:[]});await client.detach();}};
}

for(const variant of [{width:320,height:568,embedded:false},{width:390,height:844,embedded:true}]){
  test("操作マニュアルの直前実DOM・見出し・連続戻り "+variant.width,async({page})=>{
    await page.setViewportSize({width:variant.width,height:variant.height});
    if(variant.embedded){
      await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
      await page.goto("/");await page.getByRole("button",{name:"設定",exact:true}).click();
      await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
    }else await page.goto("/manual");
    const host=page.locator(".guide-retained-host");
    const front=host.locator("[data-back-retained-front]");
    const rear=host.locator("[hidden][data-back-retained]");
    await expect(front.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
    await front.evaluate(el=>el.setAttribute("data-test-original","home"));
    await front.getByRole("link",{name:/商品 登録・在庫/}).click();
    await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
    await expect(rear).toHaveCount(1);await expect(rear).toHaveAttribute("data-test-original","home");
    await front.evaluate(el=>el.setAttribute("data-test-original","category"));
    await front.getByRole("link",{name:/商品を登録する/}).first().click();
    await expect(front.locator("article")).toBeVisible();
    await expect(rear).toHaveCount(1);await expect(rear).toHaveAttribute("data-test-original","category");
    await expect(host.locator("[data-test-original=home]")).toHaveCount(0);
    await expect.poll(()=>page.evaluate(()=>!document.documentElement.hasAttribute("data-pos-detail-slide"))).toBe(true);
    const first=await drag(page,front,false);
    try{
      await expect(host.locator("[data-back-retained-active]")).toHaveCount(1);
      // The first touchmove makes the retained pane active synchronously.
      // Motion paints the most recent pointer offset on the next render
      // frame; wait for that real geometry while the finger is still down.
      await expect.poll(()=>host.evaluate(el=>{
        const r=el.querySelector<HTMLElement>("[data-back-retained-active]"),f=el.querySelector<HTMLElement>("[data-back-retained-front]");
        return r&&f?f.getBoundingClientRect().x-r.getBoundingClientRect().x:-1;
      }),{timeout:2000,intervals:[16,32,50,100]}).toBeGreaterThan(first.dx-3);
      const frame=await host.evaluate(el=>{
        const r=el.querySelector<HTMLElement>("[data-back-retained-active]")!,f=el.querySelector<HTMLElement>("[data-back-retained-front]")!;
        return {rear:r.dataset.testOriginal,heading:r.querySelector("h1")?.textContent,front:f.getBoundingClientRect().x-rearX(r),dim:r.style.filter,duplicate:el.querySelectorAll("[data-back-retained-active]").length};
        function rearX(node:HTMLElement){return node.getBoundingClientRect().x;}
      });
      expect(frame.rear).toBe("category");expect(frame.heading).toBe("商品");expect(frame.front).toBeGreaterThan(first.dx-3);expect(frame.dim).toContain("brightness(");expect(frame.duplicate).toBe(1);
    }finally{await first.end();}
    await expect(host.locator("[data-back-retained-active]")).toHaveCount(0);
    await expect(front.locator("article")).toBeVisible();
    const second=await drag(page,front,true);
    await expect(host.locator("[data-back-retained-active]")).toHaveCount(1);
    await second.end();
    await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
    await expect(front).toHaveAttribute("data-test-original","category");
    await expect(rear).toHaveCount(1);await expect(rear.locator("h1")).toHaveText("操作マニュアル");
    const third=await drag(page,front,true);
    await expect(host.locator("[data-back-retained-active]")).toHaveCount(1);
    await expect(host.locator("[data-back-retained-active] h1")).toHaveText("操作マニュアル");
    await third.end();
    await expect(front.getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
    await expect(rear).toHaveCount(0);
    await expect(host.locator("[data-guide-screen]")).toHaveCount(1);
  });
}
