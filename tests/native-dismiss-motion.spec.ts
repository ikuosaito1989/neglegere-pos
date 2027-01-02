import {test,expect,type Page} from "@playwright/test";
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
type Frame={at:number;x:number|null;rear:number|null;navX:number;navY:number;rearCount:number;slide:boolean;destination:boolean};
async function open(page:Page){
  await button(page,"アカウント管理").click();
  const title=page.getByRole("heading",{name:"アカウント管理",exact:true});
  await expect(title).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  return title;
}
async function arm(page:Page,event:"touchend"|"touchcancel"){
  await page.evaluate(event=>{
    const front=document.querySelector<HTMLElement>("[data-back-live]")!,rear=document.querySelector<HTMLElement>("[data-back-retained-active]")!,nav=document.querySelector<HTMLElement>("body > nav")!;
    if(!front||!rear||!nav)throw Error("Expected real retained geometry before release");
    const initial=front.getBoundingClientRect().x,base=JSON.parse(rear.dataset.backRetained!).x,navBox=nav.getBoundingClientRect();
    const state={initial,base,navX:navBox.x,navY:navBox.y,frames:[] as Frame[]};
    Object.assign(window,{nativeDismissFrames:state});
    document.addEventListener(event,()=>{
      const start=performance.now();
      const sample=(at:number)=>{
        const visible=front.isConnected&&front.getClientRects().length>0;
        state.frames.push({at:at-start,x:visible?front.getBoundingClientRect().x:null,rear:rear.hasAttribute("data-back-retained-active")?rear.getBoundingClientRect().x:null,
          navX:nav.getBoundingClientRect().x,navY:nav.getBoundingClientRect().y,
          rearCount:document.querySelectorAll("[data-back-retained-active]").length,
          slide:document.documentElement.hasAttribute("data-pos-detail-slide"),destination:!front.isConnected});
        if(at-start<650)requestAnimationFrame(sample);
      };requestAnimationFrame(sample);
    },{once:true,capture:true});
  },event);
}
const samples=(page:Page)=>page.evaluate(()=> (window as unknown as {nativeDismissFrames:{initial:number;base:number;navX:number;navY:number;frames:Frame[]}}).nativeDismissFrames);
test("短い高速フリックの残距離が連続して退場し、取消も原点へ連続して戻る",async({page,context,browserName})=>{
  test.skip(browserName!=="chromium","real CDP touch");
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
  await page.goto("/");await button(page,"設定").click();
  const title=await open(page),client=await context.newCDPSession(page);
  const box=(await title.boundingBox())!,x=box.x+10,y=box.y+box.height/2;
  const origin=(await title.boundingBox())!.x;
  // The heading is inset inside the translated intact pane. The CDP
  // drag checks the heading, but release samples use the pane rectangle.
  const frontOrigin=(await page.locator("main [data-back-retained-front]").filter({has:title}).boundingBox())!.x;
  const send=(type:"touchStart"|"touchMove"|"touchEnd"|"touchCancel",dx:number,timestamp:number)=>client.send("Input.dispatchTouchEvent",{type,timestamp,touchPoints:type==="touchEnd"||type==="touchCancel"?[]:[{x:x+dx,y}]});
  const drag=async(dx:number,elapsed:number)=>{
    const start=Date.now()/1000-elapsed-.3;
    await send("touchStart",0,start);await send("touchMove",dx*.35,start+elapsed*.4);await send("touchMove",dx,start+elapsed*.8);
    await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-origin-dx)).toBeLessThanOrEqual(2);
    await expect(page.locator("[data-back-retained-active]")).toHaveCount(1);
    return start+elapsed;
  };
  const cancelAt=await drag(95,.55);
  const rearBefore=await page.locator("[data-back-retained-active]").evaluate(el=>({x:el.getBoundingClientRect().x,base:JSON.parse((el as HTMLElement).dataset.backRetained!).x}));
  expect(rearBefore.x).toBeLessThan(rearBefore.base-12);
  await arm(page,"touchend");await send("touchEnd",95,cancelAt+.15);
  await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-origin)).toBeLessThanOrEqual(1);
  await expect(page.locator("[data-back-retained-active],[data-pos-back-settling]")).toHaveCount(0);
  await expect.poll(async()=>(await samples(page)).frames.length).toBeGreaterThan(5);
  const cancel=await samples(page);
  expect(cancel.frames.some(f=>f.x!==null&&f.rear!==null&&f.x<cancel.initial-5&&f.x>frontOrigin+4)).toBe(true);
  expect(cancel.frames.every(f=>!f.slide&&f.rearCount<=1&&!f.destination&&Math.abs(f.navX-cancel.navX)<=1&&Math.abs(f.navY-cancel.navY)<=1)).toBe(true);
  const commitAt=await drag(55,.09);
  await arm(page,"touchend");await send("touchEnd",55,commitAt);
  await expect(title).toHaveCount(0);await expect(button(page,"アカウント管理")).toBeVisible();
  await expect.poll(async()=>(await samples(page)).frames.length).toBeGreaterThan(5);
  const commit=await samples(page),visible=commit.frames.filter(f=>f.x!==null&&f.rear!==null);
  // Previously the old pane vanished directly after a ~11–20% flick. The
  // actual browser now paints more than one intermediate release frame.
  expect(visible.filter(f=>f.x!>commit.initial+8&&f.x!<frontOrigin+375-4).length).toBeGreaterThanOrEqual(2);
  expect(visible.some(f=>f.x!>frontOrigin+375*.65)).toBe(true);
  expect(visible.every(f=>f.x!>=commit.initial-1)).toBe(true);
  expect(visible.at(-1)!.rear!).toBeGreaterThan(visible[0].rear!);
  expect(commit.frames.every(f=>!f.slide&&f.rearCount<=1&&Math.abs(f.navX-commit.navX)<=1&&Math.abs(f.navY-commit.navY)<=1)).toBe(true);
  await expect(page.locator("[data-back-retained-active],[data-pos-back-settling],[data-back-front-paper],[data-back-rear-paper],[data-back-chrome-render]")).toHaveCount(0);
  await client.detach();
});

test("View Transition未対応・動きを減らす設定でも実Backを一度だけ完了",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>{Object.defineProperty(document,"startViewTransition",{value:undefined,configurable:true});Object.defineProperty(navigator,"standalone",{get:()=>true});});
  await page.goto("/");await button(page,"設定").click();
  let title=await open(page);
  await button(page,"戻る").click();
  await expect(title).toHaveCount(0);
  await expect(button(page,"アカウント管理")).toBeVisible();
  await expect(page.locator("[data-back-retained-active],[data-pos-back-settling]")).toHaveCount(0);
  await page.emulateMedia({reducedMotion:"reduce"});
  title=await open(page);await button(page,"戻る").click();
  await expect(title).toHaveCount(0);await expect(page.locator("[data-back-retained-active],[data-pos-back-settling]")).toHaveCount(0);
});

test("詳細画面の進入と押し戻りは同じ260msの実スライド",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>{
    const nativeStart=document.startViewTransition?.bind(document);
    if(!nativeStart)return;
    const effects:{direction:string;durations:number[];names:string[]}[]=[];
    Object.assign(window,{pairedDetailEffects:effects});
    document.startViewTransition=(update)=>{
      const direction=document.documentElement.dataset.posDetailSlide??"";
      const result=nativeStart(update);
      void result.ready.then(()=>{
        // At readiness the real CSS snapshot effects already exist, before
        // Motion takes over. These are actual browser effects, not a delay.
        const slides=document.getAnimations().filter(animation=>{
          const effect=animation.effect as KeyframeEffect|null;
          return effect?.pseudoElement==="::view-transition-old(root)"||effect?.pseudoElement==="::view-transition-new(root)";
        });
        effects.push({direction,durations:slides.map(animation=>Number(animation.effect?.getComputedTiming().duration)),names:slides.map(animation=>(animation.effect as KeyframeEffect).pseudoElement??"")});
      }).catch(()=>undefined);
      return result;
    };
  });
  await page.goto("/");
  test.skip(!await page.evaluate(()=>typeof document.startViewTransition==="function"),"legacy fallback tested separately");
  await button(page,"設定").click();const title=await open(page);
  await button(page,"戻る").click();await expect(title).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const effects=await page.evaluate(()=>(window as unknown as {pairedDetailEffects:{direction:string;durations:number[];names:string[]}[]}).pairedDetailEffects);
  for(const direction of ["forward","back"]){
    const effect=effects.find(row=>row.direction===direction);
    expect(effect,JSON.stringify(effects)).toBeDefined();
    expect(effect!.names).toContain("::view-transition-old(root)");expect(effect!.names).toContain("::view-transition-new(root)");
    expect(effect!.durations.every(duration=>duration===260)).toBe(true);
  }
});
