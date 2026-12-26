import {expect,test} from "@playwright/test";
import {mkdirSync} from "node:fs";
test.use({isMobile:false,hasTouch:false,deviceScaleFactor:1,colorScheme:"light",reducedMotion:"reduce"});
test("LPプレビュー",async({page})=>{
  mkdirSync("lp-preview",{recursive:true});
  for(const [name,width,height] of [["desktop",1440,1000],["mobile",390,844]] as const){
    await page.setViewportSize({width,height});
    await page.goto("/lp/");
    await expect(page.locator(".pos-lp")).toBeVisible();
    for(const img of await page.locator(".pos-lp img").all()){
      await img.scrollIntoViewIfNeeded();
      await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
    }
    await page.evaluate(async()=>{ await document.fonts.ready;window.scrollTo(0,0);});
    await page.screenshot({path:"lp-preview/"+name+"-top.png",animations:"disabled"});
    await page.screenshot({path:"lp-preview/"+name+"-full.png",fullPage:true,animations:"disabled"});
  }
});
