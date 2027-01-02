import {test,expect} from "@playwright/test";

test.use({serviceWorkers:"block"});

test("階層のMotionスナップショットは2枚の不透明面、旧WebViewは即時または既存安全fallback",async({page})=>{
  await page.addInitScript(()=>{
    const samples:unknown[]=[];Object.assign(window,{motionSnapshotSamples:samples});
    const original=document.startViewTransition?.bind(document);
    if(!original)return;
    document.startViewTransition=callback=>{
      const transition=original(callback);
      void transition.ready.then(()=>requestAnimationFrame(()=>{
        const root=document.documentElement;
        const animations=document.getAnimations().map(a=>{
          const e=a.effect as KeyframeEffect;
          return {pseudo:e.pseudoElement,duration:e.getComputedTiming().duration,keys:e.getKeyframes().map(k=>k.transform).filter(Boolean)};
        });
        samples.push({motion:root.hasAttribute("data-pos-motion-snapshot"),direction:root.dataset.posDetailSlide,
          opacity:[getComputedStyle(root,"::view-transition-old(root)").opacity,getComputedStyle(root,"::view-transition-new(root)").opacity],animations});
      })).catch(()=>undefined);
      return transition;
    };
  });
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("設定").click();await b("店舗情報").click();
  await expect(page.locator(".store-info-screen")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await b("戻る").click();await expect(b("店舗情報")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const result=await page.evaluate(()=>(window as unknown as {motionSnapshotSamples:{motion:boolean;direction:string;opacity:string[];animations:{pseudo:string;duration:number;keys:string[]}[]}[]}).motionSnapshotSamples);
  if(await page.evaluate(()=>typeof document.startViewTransition==="function")){
    expect(result.map(s=>s.direction)).toEqual(["forward","back"]);
    for(const s of result){
      expect(s.opacity).toEqual(["1","1"]);
      if(s.motion){
        const planes=s.animations.filter(a=>a.keys.length&&["::view-transition-old(root)","::view-transition-new(root)"].includes(a.pseudo));
        expect(planes).toHaveLength(2);
        expect(planes.every(a=>a.duration===260&&a.keys.length===2)).toBe(true);
      }
    }
    if(page.context().browser()?.browserType().name()==="chromium")expect(result.every(s=>s.motion)).toBe(true);
  }
  await page.evaluate(()=>Object.defineProperty(document,"startViewTransition",{value:undefined,configurable:true}));
  await b("店舗情報").click();await expect(page.locator(".store-info-screen")).toBeVisible();
  await b("戻る").click();await expect(b("店舗情報")).toBeVisible();
});

test("スケルトンの実Motionループは軽減設定と画像確定で残留しない",async({page})=>{
  let release!:()=>void;const wait=new Promise<void>(r=>release=r);
  await page.route("**/manual-shots/register-current.webp",async route=>{await wait;await route.continue();});
  try{
    await page.goto("/manual#article=first-sale",{waitUntil:"domcontentloaded"});
    const image=page.locator('img[src="/manual-shots/register-current.webp"]');
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute("data-skeleton-image","loading");
    await expect.poll(()=>image.evaluate(el=>el.getAnimations().some(a=>a.effect?.getTiming().iterations===Infinity))).toBe(true);
    const before=await image.boundingBox();
    await page.emulateMedia({reducedMotion:"reduce"});
    await expect.poll(()=>image.evaluate(el=>el.getAnimations().length)).toBe(0);
    await page.emulateMedia({reducedMotion:"no-preference"});
    await expect.poll(()=>image.evaluate(el=>el.getAnimations().some(a=>a.effect?.getTiming().iterations===Infinity))).toBe(true);
    release();await expect(image).toHaveAttribute("data-skeleton-image","ready");
    await expect.poll(()=>image.evaluate(el=>el.getAnimations().length)).toBe(0);
    const after=await image.boundingBox();expect(after).toEqual(before);
  }finally{release();}
});
