import {expect,type Page} from "@playwright/test";

type Fault={step:string;kind:string;target:string;detail:string};
type Result={frames:number;mutations:number;steps:Record<string,number>;faults:Fault[]};

/**
 * A lightweight paint-boundary observer, not a screenshot-comparison or a
 * human usability measurement. Record every rAF and inspect active animation
 * keyframes as well: a loaded runner may miss a short fade in actual sampling.
 * Only business-screen surfaces are included, never disabled controls, QR,
 * individual icons, selection indicators, loading bars or transient toasts.
 * The source and destination may both be present during opaque slides.
 * Mutation observation separately checks semantic errors which can appear and
 * disappear between assertions, including beneath an intentional overlay.
 */
export async function startVisualContinuity(page:Page,options:{forbid?:string[]}={}){
  await page.evaluate(({forbid})=>{
    // A retained layout adds a wrapper without changing the real business
    // surfaces. Observe the actual sections, not the empty/hidden wrapper.
    const retainedSections=[
      "body > main [data-back-retained-pane] > section",
      "body > main [data-back-retained-pane] > .split > section",
      "body > main [data-back-retained-pane] > .split > .stack > section",
      "body > main [data-back-retained-pane] > .settings-groups > section",
      "body > main [data-back-retained-pane] > .settings-groups > .settings-group",
      "body > main [data-back-retained-front] > section",
    ];
    const surfaceSelector=[
      ...retainedSections,
      "body > main","body > header","body > nav","body > main > .shop-bar",
      "body > main > section","body > main > form","body > main > .product-list-layout",
      "body > main > .split","body > main > .stack","body > main > .settings-groups",
      "body > main .stack > section","body > main .settings-group","dialog[open]",
    ].join(",");
    const contentSelector=[
      ...retainedSections,
      "body > main > section","body > main > form","body > main > .product-list-layout",
      "body > main > .split","body > main > .stack","body > main > .settings-groups",
      "body > main > .scanner","body > main .scanner.active","dialog[open]",
    ].join(",");
    const overlaySelector='.loading-overlay[data-loading],.navigation-preparation-overlay';
    const result:Result={frames:0,mutations:0,steps:{},faults:[]};
    let step="start",running=true,schedule=0;
    const recorded=new Set<string>();
    const label=(el:Element)=>el.tagName.toLowerCase()+(el.classList.length?"."+Array.from(el.classList).slice(0,3).join("."):"")+(el.getAttribute("aria-label")?"["+el.getAttribute("aria-label")+"]":"");
    function fault(kind:string,target:string,detail:string){
      const key=[step,kind,target].join("|");
      if(recorded.has(key))return;
      recorded.add(key);
      result.faults.push({step,kind,target,detail});
    }
    function onScreen(el:Element){
      if(el.getClientRects().length===0)return false;
      const r=el.getBoundingClientRect();
      const w=Math.min(innerWidth,r.right)-Math.max(0,r.left);
      const h=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);
      if(w<8||h<8)return false;
      let e:Element|null=el;
      while(e){const s=getComputedStyle(e);if(s.display==="none"||s.visibility==="hidden"||s.visibility==="collapse")return false;e=e.parentElement;}
      return true;
    }
    function semanticCheck(){
      // Search just semantic headings/status/alerts in the *live* app. Never
      // scan arbitrary hidden text.
      for(const el of document.querySelectorAll('body > main h2,body > main [role="alert"],body > main [role="status"],dialog[open] [role="alert"],dialog[open] h2')){
        const value=el.textContent?.trim()??"";
        if(forbid.some(phrase=>value.includes(phrase))&&el.getClientRects().length>0){
          fault("unexpected-state",label(el),value.slice(0,120));
        }
      }
    }
    function frame(){
      if(!running)return;
      result.frames++;result.steps[step]=(result.steps[step]??0)+1;
      for(const el of document.querySelectorAll(surfaceSelector)){
        if(!onScreen(el))continue;
        const opacity=Number(getComputedStyle(el).opacity);
        if(opacity<.985)fault("surface-opacity",label(el),opacity.toFixed(3));
      }
      // An opacity animation on a real screen is disallowed even if CPU
      // scheduling jumps over its first frame. Document.getAnimations avoids
      // depending on private selector names or a constant frame interval.
      for(const animation of document.getAnimations()){
        if(animation.playState!=="running"&&!animation.pending)continue;
        const effect=animation.effect;
        if(!(effect instanceof KeyframeEffect)||!(effect.target instanceof Element))continue;
        const target=effect.target;
        if(!target.matches(surfaceSelector)||!onScreen(target))continue;
        const opacity=effect.getKeyframes().map(k=>k.opacity).filter(v=>v!==undefined).map(Number);
        if(opacity.some(v=>Number.isFinite(v)&&v<.985))fault("surface-opacity-keyframes",label(target),JSON.stringify(opacity));
      }
      // During a native View Transition, snapshots may contain the old
      // screen even though the arriving DOM has not been painted; use the
      // opaque-surface check above and test its final landmark separately.
      if(!document.documentElement.hasAttribute("data-pos-detail-slide")&&
          !Array.from(document.querySelectorAll(overlaySelector)).some(onScreen)&&
          !Array.from(document.querySelectorAll(contentSelector)).some(onScreen)){
        fault("no-business-surface","body > main","No live screen/dialog or explicit loading overlay");
      }
      semanticCheck();
      schedule=requestAnimationFrame(frame);
    }
    const observer=new MutationObserver(()=>{result.mutations++;semanticCheck();});
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true,attributeFilter:["class","style","hidden","open","aria-hidden","data-loading"]});
    const probe={mark:(name:string)=>{step=name;},stop:()=>{running=false;cancelAnimationFrame(schedule);observer.disconnect();return result;}};
    (window as unknown as {__visualContinuity:typeof probe}).__visualContinuity=probe;
    schedule=requestAnimationFrame(frame);
  },{forbid:options.forbid??[]});
}

/** Keep recording while the destination settles; no dependence on a magic
 * millisecond delay. Wait for at least three animation frames to be sampled. */
export async function visualStep(page:Page,name:string){
  await page.evaluate(name=>{
    (window as unknown as {__visualContinuity:{mark:(name:string)=>void}}).__visualContinuity.mark(name);
  },name);
}
export async function visualFrames(page:Page){
  await page.evaluate(()=>new Promise<void>(resolve=>{
    let n=3;function tick(){if(--n===0)resolve();else requestAnimationFrame(tick);}requestAnimationFrame(tick);
  }));
}
export async function assertVisualContinuity(page:Page,steps:readonly string[]){
  await visualFrames(page);
  const result=await page.evaluate(()=>(window as unknown as {__visualContinuity:{stop:()=>Result}}).__visualContinuity.stop());
  // Require sampling for each action so a suspended WebKit window never
  // silently passes by producing zero screenshots/frames.
  for(const step of steps)expect(result.steps[step]??0,`Animation frames observed: ${step}`).toBeGreaterThan(0);
  expect(result.mutations).toBeGreaterThan(0);
  expect(result.faults,`Business-surface continuity: ${result.frames} frames, ${result.mutations} DOM changes`).toEqual([]);
  return result;
}
