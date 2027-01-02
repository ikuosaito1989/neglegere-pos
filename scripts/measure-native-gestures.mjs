/**
 * External synthetic-touch measurement for identical 375x667 POS builds.
 * Run an existing production build, then from the repository root:
 *   POS_URL=http://127.0.0.1:3000 OUT=trace.json ITERATIONS=100 node scripts/measure-native-gestures.mjs
 * Use the Playwright Chromium install by default. For exact same-browser
 * comparisons override CHROMIUM_EXECUTABLE_PATH. Never point at real shop data.
 * The CDP input timestamps are fixed per intended gesture; actual browser
 * arrival times and rAF are recorded independently. Frame drop estimates
 * assume 60Hz and describe this machine, not device refresh/compositor FPS.
 * CDP is not a physical iPhone compositor; results describe THIS browser/CPU.
 * No route rewriting, fake frame clocks, app instrumentation or real data.
 */
import {createRequire} from "node:module";
import {writeFile} from "node:fs/promises";
import {performance as nodePerformance} from "node:perf_hooks";
const require=createRequire(import.meta.url);
const {chromium}=require("playwright");
const {expect}=require("@playwright/test");
const URL=process.env.POS_URL??"http://127.0.0.1:3000", OUT=process.env.OUT??"motion-trace.json";
const count=Number(process.env.ITERATIONS??100);
if(!Number.isInteger(count)||count<0||count>1000)throw Error("ITERATIONS must be an integer from 0 to 1000");
if(!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(URL))throw Error("POS_URL must be an isolated loopback test server");
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:["--no-sandbox","--disable-dev-shm-usage","--use-gl=angle","--use-angle=swiftshader"]});
const context=await browser.newContext({viewport:{width:375,height:667},hasTouch:true,isMobile:true,deviceScaleFactor:2,reducedMotion:"no-preference",serviceWorkers:"block"});
await context.addInitScript(()=>{Object.defineProperty(navigator,"standalone",{get:()=>true});localStorage.setItem("pos.manualRuri.autoDisabled","1")});
await context.route("**/*",route=>new globalThis.URL(route.request().url()).origin===new globalThis.URL(URL).origin?route.continue():route.abort());
const page=await context.newPage(),cdp=await context.newCDPSession(page);
const records=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
const q=(p)=>page.getByRole("button",{name:p,exact:true});
const host=page.locator(".guide-retained-host"),front=host.locator("[data-back-retained-front]"),article=front.locator("article");
async function settled(){
  await expect.poll(()=>page.evaluate(()=>!document.documentElement.hasAttribute("data-pos-back-live")&&!document.documentElement.hasAttribute("data-pos-detail-slide")&&document.querySelectorAll("[data-back-retained-active]").length===0)).toBe(true);
}
async function openArticle(){
  await front.getByRole("link",{name:/商品を登録する/}).first().click();
  await expect(article).toBeVisible({timeout:15000});await settled();
}
async function arm(selectors){
  await page.evaluate(selectors=>{
    const previous=window.__motionProbe;
    previous?.stop();
    const trace={events:[],frames:[],running:true,stop:null};
    const get=()=>document.querySelector(selectors.front);
    const original=get(),nav=document.querySelector("nav[aria-label='メインメニュー']")??document.querySelector("nav");
    if(!original)throw Error("missing original front");
    const initial=original.getBoundingClientRect();
    trace.initial={x:initial.x,y:initial.y,width:initial.width,nav:nav?.getBoundingClientRect().x??null};
    const capture=e=>{
      const touch=e.touches[0]??e.changedTouches[0];
      trace.events.push({type:e.type,at:performance.now(),stamp:e.timeStamp,x:touch?.clientX??null,y:touch?.clientY??null});
    };
    for(const name of ["touchstart","touchmove","touchend","touchcancel"])window.addEventListener(name,capture,{capture:true,passive:true});
    let id;
    function sample(now){
      if(!trace.running)return;
      const r=document.querySelector("[data-back-retained-active]"),f=get(),box=f?.getBoundingClientRect(),rb=r?.getBoundingClientRect(),n=nav?.getBoundingClientRect();
      const visibleSurface=f??document.querySelector("body > main");
      const style=visibleSurface?getComputedStyle(visibleSurface):null,rs=r?getComputedStyle(r):null;
      trace.frames.push({at:now,front:box?.x??null,y:box?.y??null,width:box?.width??null,rear:rb?.x??null,nav:n?.x??null,original:original===f&&original.isConnected,
        active:document.querySelectorAll("[data-back-retained-active]").length,dim:rs?.filter??null,opacity:style?.opacity??null,visible:!!(f??document.querySelector("body > main"))?.getClientRects().length,transition:document.documentElement.getAttribute("data-pos-detail-slide"),drag:document.documentElement.hasAttribute("data-pos-back-live")});
      id=requestAnimationFrame(sample);
    }
    id=requestAnimationFrame(sample);
    trace.stop=()=>{trace.running=false;cancelAnimationFrame(id);for(const name of ["touchstart","touchmove","touchend","touchcancel"])window.removeEventListener(name,capture,true);};
    window.__motionProbe=trace;
  },selectors);
}
async function stop(){
  return page.evaluate(()=>{const p=window.__motionProbe;p.stop();return {events:p.events,frames:p.frames,initial:p.initial}});
}
async function send(type,x,y,timestamp){
  const active=type==="touchStart"||type==="touchMove";
  await cdp.send("Input.dispatchTouchEvent",{type,timestamp,touchPoints:active?[{x,y}]:[]});
}
async function traceDrag({name,dx,duration,commit,hold=0,ending="touchEnd"},selector,heading){
  await settled();await heading.scrollIntoViewIfNeeded();
  const box=await page.locator(selector).boundingBox(),h=await heading.boundingBox();
  if(!box||!h)throw Error("Missing drag origin");
  const x=Math.max(38,box.x+35),y=h.y+h.height/2;
  const hit=await page.evaluate(({x,y,selector})=>!!document.elementFromPoint(x,y)?.closest(selector),{x,y,selector});
  if(!hit)throw Error("Bad physical hit for "+name);
  await arm({front:selector});await wait(34);
  const steps=name.startsWith("stress-")?4:Math.max(2,Math.round(duration/16.7));const base=Date.now()/1000-.2;await send("touchStart",x,y,base);
  const started=nodePerformance.now();
  for(let i=1;i<=steps;i++){
    await wait(started+duration*i/steps-nodePerformance.now());
    await send("touchMove",x+dx*i/steps,y,base+duration*i/steps/1000);
  }
  await wait(hold);await send(ending,x+dx,y,base+(duration+hold+10)/1000);
  // Wait for real animation completion AND a short final compositor observation.
  await settled();await wait(85);
  // A time-only tail can elapse before any frame on a loaded CPU. Observe
  // two actual new rAF callbacks after settled DOM, never synthesize frames.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const trace=await stop();records.push({name,dx,duration,commit,hold,ending,...trace});
  return trace;
}
function quantile(values,f){if(!values.length)return null;const a=values.slice().sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.ceil(a.length*f)-1)];}
function summarize(r){
  const start=r.events.find(e=>e.type==="touchstart"),end=r.events.findLast(e=>e.type==="touchend"||e.type==="touchcancel");
  if(!start||!end)return {name:r.name,error:"missing real input events"};
  const firstMove=r.events.find(e=>e.type==="touchmove"&&e.x-start.x>=10);
  const moved=r.frames.find(f=>f.at>=firstMove?.at&&f.original&&f.front!==null&&Math.abs(f.front-r.initial.x)>2);
  const live=r.frames.filter(f=>f.at>=start.at&&f.at<=end.at&&f.original&&f.active===1);
  const after=r.frames.filter(f=>f.at>=end.at),last=after.at(-1);
  const release=after.find(f=>r.commit?!f.original&&f.active===0:f.original&&f.active===0&&Math.abs(f.front-r.initial.x)<1);
  const frameGaps=r.frames.slice(1).map((f,i)=>f.at-r.frames[i].at).filter(x=>x>0);
  const tracking=live.flatMap(f=>{const m=r.events.findLast(e=>e.type==="touchmove"&&e.at<=f.at);return m?[Math.abs((f.front-r.initial.x)-(m.x-start.x))]:[]});
  const firstObserved=live[0],rearXs=live.map(f=>f.rear).filter(x=>x!==null);
  return {name:r.name,deliveredInputDurationMs:end.at-start.at,eventTimestampDurationMs:end.stamp-start.stamp,initialLatencyMs:moved&&firstMove?moved.at-firstMove.at:null,releaseSettleMs:release?release.at-end.at:null,settled:!!release,frameGapP95Ms:quantile(frameGaps,.95),
    droppedFramesEstimate:frameGaps.reduce((sum,g)=>sum+Math.max(0,Math.round(g/16.667)-1),0),trackingErrorP95Px:quantile(tracking,.95),sampleCount:r.frames.length,liveCount:live.length,
    rearTravelPx:rearXs.length?Math.max(...rearXs)-Math.min(...rearXs):null,frontTravelPx:live.length?Math.max(...live.map(f=>f.front-r.initial.x)):null,initialRearX:firstObserved?.rear??null,lastRearX:live.at(-1)?.rear??null,dim:[firstObserved?.dim??null,live.at(-1)?.dim??null],
    maxActive:Math.max(...r.frames.map(f=>f.active)),navTravelPx:r.initial.nav===null?null:Math.max(...r.frames.filter(f=>f.nav!==null).map(f=>Math.abs(f.nav-r.initial.nav))),blankFrames:r.frames.filter(f=>!f.visible).length,nonOpaqueFrames:r.frames.filter(f=>f.opacity!==null&&Number(f.opacity)<.999).length,last};
}
try{
  await page.goto(URL+"/manual");
  await expect(front.getByRole("heading",{name:"機能別ガイド"})).toBeVisible({timeout:20000});
  await front.getByRole("link",{name:/商品 登録・在庫/}).click();await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
  await openArticle();
  const selector=".guide-retained-host [data-back-retained-front]";
  const scenarios=[
    {name:"slow-cancel",dx:105,duration:520,hold:110,commit:false},
    {name:"explicit-touchcancel",dx:110,duration:180,commit:false,ending:"touchCancel"},
    {name:"distance-commit",dx:205,duration:420,commit:true},
    {name:"fast-short-commit",dx:100,duration:100,commit:true}
  ];
  for(const s of scenarios){
    await traceDrag(s,selector,front.locator(".guide-paper h2").first());
    if(s.commit){await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();await openArticle();}
    else await expect(article).toBeVisible();
    await expect(host.locator("[data-back-retained-active]")).toHaveCount(0);
    console.log("PROFILE",JSON.stringify(summarize(records.at(-1))));
  }
  // Long stress alternates actual touchcancel and distance-commit, never
  // synthesizes a nav event or bypasses the visible UI. Explicit selection reopens.
  for(let i=0;i<count;i++){
    const s=i%2?{name:"stress-commit-"+i,dx:205,duration:160,commit:true}:{name:"stress-cancel-"+i,dx:80,duration:140,commit:false,ending:"touchCancel"};
    await traceDrag(s,selector,front.locator(".guide-paper h2").first());
    if(s.commit){await expect(front.getByRole("heading",{name:"商品",exact:true})).toBeVisible();await openArticle();}
    else await expect(article).toBeVisible();
    await expect(host.locator("[data-back-retained-active]")).toHaveCount(0);
    await expect(host.locator("[hidden][data-back-retained]")).toHaveCount(1);
    if((i+1)%10===0)console.log("STRESS COMPLETED",i+1);
  }
  // Embedded POS detail: fixed bottom navigation stays at its actual original x.
  await page.goto(URL+"/");await q("設定").click();await q("アカウント管理").click();
  const detail=page.getByRole("heading",{name:"アカウント管理",exact:true});await expect(detail).toBeVisible({timeout:20000});
  const mainSelector="main [data-back-retained-front]";
  const mainFront=page.locator(mainSelector).filter({has:detail});
  // Find exact DOM used for the gesture without changing it.
  await expect(mainFront).toBeVisible();
  await traceDrag({name:"fixed-nav-cancel",dx:110,duration:180,commit:false,ending:"touchCancel"},mainSelector,detail);
  await expect(detail).toBeVisible();
  await traceDrag({name:"fixed-nav-commit",dx:205,duration:240,commit:true},mainSelector,detail);
  await expect(q("アカウント管理")).toBeVisible();
} finally{
  const summaries=records.map(summarize);
  const stress=summaries.filter(r=>r.name.startsWith("stress-"));
  const report={url:URL,viewport:[375,667],browser:browser.version(),requestedIterations:count,completedIterations:stress.length,
    results:summaries,aggregate:{initialLatencyP95Ms:quantile(stress.map(r=>r.initialLatencyMs).filter(x=>x!==null),.95),settlingP95Ms:quantile(stress.map(r=>r.releaseSettleMs).filter(x=>x!==null),.95),frameGapP95Ms:quantile(stress.map(r=>r.frameGapP95Ms).filter(x=>x!==null),.95),missingRelease:stress.filter(r=>!r.settled).length,duplicateRear:stress.filter(r=>r.maxActive>1).length},records};
  await writeFile(OUT,JSON.stringify(report,null,2));console.log(JSON.stringify({...report,records:undefined,results:summaries.filter(r=>!r.name.startsWith("stress-"))},null,2));
  await browser.close();
}
