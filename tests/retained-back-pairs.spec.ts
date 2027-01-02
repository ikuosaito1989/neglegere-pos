import {test,expect,type Page,type Locator} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
async function addProduct(page:Page){
 await page.goto("/");await b(page,"商品").click();await b(page,"商品を登録").click();
 await page.getByLabel("商品名",{exact:true}).fill("合成在庫商品");await page.getByLabel("価格（円）").fill("120");
 await page.getByLabel("在庫数",{exact:false}).first().fill("5");
 await b(page,"保存する").click();await expect(page.getByRole("heading",{name:"新規商品"})).toBeHidden();
}
async function drag(page:Page,title:Locator,cancel:boolean){
 await title.scrollIntoViewIfNeeded();await expect(title).toBeVisible();
 const p=await title.boundingBox();if(!p)throw Error("missing heading");
 const nav=page.locator("body > nav"),initial=(await nav.boundingBox())!;
 const client=await page.context().newCDPSession(page);
 const x=p.x+Math.min(32,p.width*.3),y=p.y+p.height/2,dx=Math.round(page.viewportSize()!.width*.28);
 const base=Date.now()/1000-.8;
 const send=(type:"touchStart"|"touchMove"|"touchEnd",offset:number,t:number)=>client.send("Input.dispatchTouchEvent",{type,timestamp:base+t,touchPoints:type==="touchEnd"?[]:[{x:x+offset,y,id:0}]});
 await send("touchStart",0,0);await send("touchMove",dx,.55);
 await expect(page.locator("[data-back-retained-active]")).toHaveCount(1);
 await expect(page.locator("[data-back-retained-active]")).toHaveAttribute("inert","");
 await expect.poll(async()=>Math.abs((await nav.boundingBox())!.x-initial.x)).toBeLessThanOrEqual(1);
 await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-p.x-dx)).toBeLessThanOrEqual(2);
 await page.screenshot({path:test.info().outputPath("retained-"+test.info().retry+"-"+(await title.textContent())!.replace(/[^\p{L}\p{N}]/gu,"")+".png"),scale:"css"});
 await send("touchEnd",dx,.56);await expect(title).toBeVisible();await expect(page.locator("[data-back-retained-active]")).toHaveCount(0);
 if(!cancel){
  const base=Date.now()/1000-.2;
  for(const [type,part] of [["touchStart",0],["touchMove",.8],["touchEnd",1]] as const)await client.send("Input.dispatchTouchEvent",{type,timestamp:base+part*.08,touchPoints:type==="touchEnd"?[]:[{x:x+(part?35:0),y,id:0}]});
  await expect(title).toBeHidden();
 }
 await client.detach();
}
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);await page.setViewportSize({width:375,height:667});await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));});
test("在庫管理の親一覧と棚卸し確認の実入力を一つずつ保持",async({page})=>{
 test.setTimeout(90000);await addProduct(page);
 await b(page,"在庫管理").click();const inventory=page.getByRole("heading",{name:"在庫管理",exact:true});
 await drag(page,inventory,true);
 await page.getByLabel("合成在庫商品の実際の数").fill("4");await b(page,"内容を確認する").click();
 await drag(page,page.getByRole("heading",{name:"在庫変更の確認"}),false);
 await expect(page.getByLabel("合成在庫商品の実際の数")).toHaveValue("4");await expect(inventory).toBeVisible();
 await drag(page,inventory,false);
 await expect(b(page,"在庫管理")).toBeVisible();
});
test("レジ検索・固定商品と支払いの前面だけから親へ戻る",async({page})=>{
 test.setTimeout(90000);await addProduct(page);await b(page,"レジ").click();
 await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:30000});
 await b(page,"商品一覧から追加").click();
 const list=page.getByRole("heading",{name:"商品一覧",exact:true});
 await drag(page,list,true);
 await page.getByRole("button",{name:/固定商品を編集/}).click();
 const pin=page.getByRole("heading",{name:"固定商品を編集"});
 // Fixed editor's common header and controls remain shared; its actual
 // preceding product list is the sole revealed retained pane.
 const group=page.locator("[data-back-retained-shared-control]");
 await expect(group).toBeVisible();
 const text=group.getByText("固定商品",{exact:true});
 await drag(page,text,true);
 await b(page,"戻る").click();await expect(pin).toBeHidden();await expect(list).toBeVisible();
 await drag(page,list,false);
 await page.getByRole("group",{name:"売れ筋商品"}).getByRole("button").first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("合成在庫商品");
 await b(page,"会計へ進む").click();
 await drag(page,page.getByRole("heading",{name:"お支払い"}),false);
 await expect(page.getByRole("region",{name:"カート"})).toContainText("合成在庫商品");
});
