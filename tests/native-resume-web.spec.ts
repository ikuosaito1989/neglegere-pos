import {test,expect} from "@playwright/test";
for(const installed of [false,true]){
  test("Web/PWA cold reload keeps its normal navigation and does not consume a native restore marker "+installed,async({page})=>{
    if(installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
    await page.goto("/");
    await page.getByRole("button",{name:"設定",exact:true}).click();
    await page.evaluate(()=>localStorage.setItem("pos.resume.available","1"));
    await page.reload();
    await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
    expect(await page.evaluate(()=>localStorage.getItem("pos.resume.available"))).toBe("1");
    await page.goto("/manual#article=new-product");
    await expect(page.locator(".op-guide article")).toBeVisible();
    await page.reload();
    await expect(page.locator(".op-guide article")).toBeVisible();
  });
}
