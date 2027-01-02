export const keyboardDismissInitialization = `
if (!/^\\/lp(?:\\/|$)/.test(location.pathname)) {
  (() => {
    const root = document.documentElement;
    const controls = 'button,a,input,textarea,select,label,summary,[contenteditable],[role=button],[role=slider],[role=radio],[role=checkbox],[role=switch],canvas,video,[data-keyboard-dismiss-ignore],.print-zoom-stage,.generic-drag,.product-swipe-row,.scanner .target,.pos-sheet-grip';
    const editable = el => el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly ||
      el instanceof HTMLInputElement && !el.disabled && !el.readOnly &&
      /^(text|search|tel|url|email|password|number)$/.test(el.type) ||
      el instanceof HTMLElement && el.isContentEditable;
    let focused = null, composing = false, nativeVisible = null, baseline = 0, width = 0, gesture;
    let recentlyBlurred = null;
    const viewportHeight = () => window.visualViewport?.height ?? innerHeight;
    const update = () => {
      if (!focused || !focused.isConnected) {root.removeAttribute("data-pos-keyboard-open");return;}
      const h=viewportHeight();
      if (width!==innerWidth) {width=innerWidth;baseline=h;}
      if (h>baseline) baseline=h;
      const visible = nativeVisible === null ? baseline-h>=100 && (window.visualViewport?.scale??1)<=1.05 : nativeVisible;
      root.toggleAttribute("data-pos-keyboard-open", visible);
    };
    window.addEventListener("pos:native-keyboard-show", () => {nativeVisible=true;update();});
    window.addEventListener("pos:native-keyboard-hide", () => {nativeVisible=false;update();});
    document.addEventListener("focusin", event => {
      if (!editable(event.target)) return;
      focused=event.target; composing=false;root.removeAttribute("data-pos-composing");
      if (!root.hasAttribute("data-pos-keyboard-open")) {baseline=viewportHeight();width=innerWidth;}
      recentlyBlurred=null;update();
    },true);
    document.addEventListener("focusout", event => {
      if (event.target!==focused) return;
      recentlyBlurred=focused;focused=null;composing=false;root.removeAttribute("data-pos-composing");
      // Let the next input's focusin preserve the current keyboard baseline.
      queueMicrotask(()=>{if(!focused){root.removeAttribute("data-pos-keyboard-open");}});
    },true);
    document.addEventListener("compositionstart", e=>{if(e.target===focused){composing=true;root.setAttribute("data-pos-composing","");}},true);
    document.addEventListener("compositionend", e=>{if(e.target===focused){composing=false;root.removeAttribute("data-pos-composing");}},true);
    window.visualViewport?.addEventListener("resize",update);
    window.addEventListener("resize",update);
    const clear = () => {gesture=undefined;};
    window.addEventListener("blur",clear);
    window.addEventListener("pagehide",clear);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clear();});
    function dismiss(el) {
      if (composing || !el || !el.isConnected || (document.activeElement!==el && editable(document.activeElement))) return false;
      if(document.activeElement===el)el.blur();
      if (nativeVisible) window.dispatchEvent(new Event("pos:hide-native-keyboard"));
      return true;
    }
    window.addEventListener("pos:dismiss-keyboard", event => {
      if (composing || !focused || !root.hasAttribute("data-pos-keyboard-open"))return;
      if (dismiss(focused)) event.preventDefault();
    });
    const scrolls = target => {
      const result=[];
      for(let el=target;el instanceof HTMLElement;el=el.parentElement){
        if(el.scrollHeight>el.clientHeight+2&&/auto|scroll/.test(getComputedStyle(el).overflowY))result.push([el,el.scrollTop]);
      }
      const scroller=document.scrollingElement;
      if(scroller)result.push([scroller,scroller.scrollTop]);
      return result;
    };
    document.addEventListener("touchstart", e => {
      clear();
      if(e.touches.length!==1||!focused||composing||!(e.target instanceof Element) ||
        e.target.closest(controls)||window.getSelection()?.toString())return;
      // A modal's explicit down-pull belongs to its own BottomSheetGrip.
      const t=e.touches[0], places=scrolls(e.target);
      gesture={id:t.identifier,x:t.clientX,y:t.clientY,input:focused,
        keyboard:root.hasAttribute("data-pos-keyboard-open"),downAllowed:
          !e.target.closest("dialog,[role=dialog],.search-focus-surface[data-search-focus]")&&places.every(([,top])=>top<=1),places,moved:false};
    },{capture:true,passive:true});
    document.addEventListener("touchmove",e=>{
      const g=gesture,t=e.touches[0];
      if(!g||e.touches.length!==1||t.identifier!==g.id){clear();return;}
      const dx=t.clientX-g.x,dy=t.clientY-g.y;
      if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
      g.moved=true;
      if(!g.downAllowed||dy<=0||Math.abs(dx)>dy*.55)clear();
    },{capture:true,passive:true});
    document.addEventListener("touchend",e=>{
      const g=gesture,t=e.changedTouches[0];clear();
      if(!g||!t||e.touches.length||t.identifier!==g.id||composing||
        (document.activeElement!==g.input&&recentlyBlurred!==g.input))return;
      const dx=t.clientX-g.x,dy=t.clientY-g.y;
      const tap=!g.moved&&Math.max(Math.abs(dx),Math.abs(dy))<8;
      const down=g.keyboard&&g.downAllowed&&dy>=64&&Math.abs(dx)<=dy*.5&&
        g.places.every(([el,top])=>Math.abs(el.scrollTop-top)<=1);
      // Never suppress normal button/label clicks or scrolling. A valid
      // blank tap or down-pull only blurs the existing input.
      if((tap||down)&&dismiss(g.input)&&down&&e.cancelable)e.preventDefault();
    },{capture:true,passive:false});
    document.addEventListener("touchcancel",clear,{capture:true,passive:true});
  })();
}
`;

export const touchInitialization = `
// Touch navigation and dialog autofocus must not paint the
// browser's keyboard focus ring. Keep real focus and the caret;
// a hardware keyboard Tab restores visible focus immediately.
const root = document.documentElement;
const coarse = window.matchMedia("(hover: none) and (pointer: coarse)");
const touchFocus = () => root.setAttribute("data-pos-touch-focus", "");
if (coarse.matches) touchFocus();
window.addEventListener("pointerdown", event => {
  if (event.pointerType === "touch" || coarse.matches) touchFocus();
  else root.removeAttribute("data-pos-touch-focus");
}, { capture: true, passive: true });
window.addEventListener("keydown", event => {
  if (event.key === "Tab") root.removeAttribute("data-pos-touch-focus");
}, true);
let pressed;
let pressPointer;
const clearPress = () => {
  pressed?.removeAttribute("data-pressed");
  pressed = undefined;
  pressPointer = undefined;
};
window.addEventListener("pointerdown", event => {
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  clearPress();
  const control = event.target.closest('button, a, summary, input[type="button"], input[type="submit"], input[type="reset"], [role="button"]');
  if (!control || control.matches(':disabled, [aria-disabled="true"]')) return;
  pressed = control;
  pressPointer = event.pointerId;
  pressed.setAttribute("data-pressed", "");
}, { capture: true, passive: true });
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  window.addEventListener(type, event => {
    if (event.pointerId === pressPointer) clearPress();
  }, true);
}
window.addEventListener("blur", clearPress);
if ("ontouchstart" in window && location.pathname !== "/lp" && location.pathname !== "/lp/") {
  for (const type of ["gesturestart", "gesturechange"]) {
    document.addEventListener(type, event => event.preventDefault(), { passive: false });
  }
}
` + keyboardDismissInitialization;
