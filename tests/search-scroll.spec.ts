import {test} from "@playwright/test";
import {exerciseSearchScroll} from "./search-scroll-scenario.mjs";
for(const width of [320,375])for(const standalone of [false,true]){
 test(`${standalone?"PWA":"Web"} ${width}px: 検索の短い結果は上下に動かず、必要な結果だけスクロール`,async({page,browserName},info)=>{
  test.skip(browserName!=="chromium","実タッチCDP・独立visualViewportシミュレーション");
  await page.setViewportSize({width,height:width===320?568:667});
  if(standalone)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  const origin=new URL(info.project.use.baseURL!).origin;
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin||route.request().url().startsWith("blob:")?route.continue():route.abort());
  await page.goto("/");
  await exerciseSearchScroll(page);
 });
}
