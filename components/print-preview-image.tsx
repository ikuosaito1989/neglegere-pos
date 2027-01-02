import {SkeletonImage} from "./skeleton";
import { motionValue, frame, cancelFrame } from "motion";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "./button";

type Point = { x: number; y: number };
type View = Point & { zoom: number };
const initial: View = { zoom: 1, x: 0, y: 0 };
const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const point = (touch: Touch) => ({ x: touch.clientX, y: touch.clientY });

/** Magnify the existing preview only. The source image and physical print
 * dimensions stay unchanged. A single finger scrolls the page at 100%. */
export function PrintPreviewImage({ url, index, jpeg, width, height }: { url: string; index: number; jpeg: boolean; width:number;height:number }) {
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(initial);
  const current = useRef(initial);
  const visual=useRef<ReturnType<typeof motionValue<View>>|null>(null);
  const zoomOutput=useRef<HTMLOutputElement>(null);
  const visualPaint=useRef<(()=>void)|null>(null);
  function show(next: View,immediate=false) {
    const el = stage.current;
    const zoom = Math.max(1, Math.min(4, next.zoom));
    const x = el ? limit(next.x, el.clientWidth * (zoom - 1) / 2) : 0;
    const y = el ? limit(next.y, el.clientHeight * (zoom - 1) / 2) : 0;
    const previousZoom=current.current.zoom;
    const value = { zoom, x, y };
    current.current = value;
    // Gesture ownership changes synchronously, not on the next Motion paint.
    el?.toggleAttribute("data-zoomed",zoom>1);
    visual.current?.set(value);
    if(immediate)visualPaint.current?.();
    const zoomChanged=previousZoom!==zoom;
    // Controls update only at zoom change and never on pan frames. The
    // visible percentage and transform are Motion-driven outside React.
    if(zoomChanged&&(zoom===1||zoom===4||previousZoom===1||previousZoom===4))setView(value);
  }
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const value=motionValue(current.current);visual.current=value;
    const paint=()=>{
      const v=value.get(),image=el.querySelector("img");
      if(image)image.style.transform=`translate(${v.x}px,${v.y}px) scale(${v.zoom})`;
      if(zoomOutput.current)zoomOutput.current.value=Math.round(v.zoom*100)+"%";
      el.toggleAttribute("data-zoomed",v.zoom>1);
    };
    const unsubscribe=value.on("change",()=>frame.render(paint));visualPaint.current=paint;paint();
    let pinch: { view: View; center: Point; distance: number } | undefined;
    let drag: { view: View; from: Point } | undefined;
    let pointer: number | undefined;
    const reset = () => { pinch = undefined; drag = undefined; pointer = undefined; };
    const start = (event: TouchEvent) => {
      if (event.touches.length >= 2) {
        const a = point(event.touches[0]), b = point(event.touches[1]);
        pinch = { view: current.current, center: middle(a,b), distance: Math.max(1, distance(a,b)) };
        drag = undefined;
        event.preventDefault();
        event.stopPropagation();
      } else if (event.touches.length === 1 && current.current.zoom > 1) {
        drag = { view: current.current, from: point(event.touches[0]) };
        event.preventDefault();
      }
    };
    const move = (event: TouchEvent) => {
      if (event.touches.length >= 2 && pinch) {
        event.preventDefault(); event.stopPropagation();
        const a = point(event.touches[0]), b = point(event.touches[1]);
        const zoom = Math.max(1, Math.min(4, pinch.view.zoom * distance(a,b) / pinch.distance));
        const center = middle(a,b), box = el.getBoundingClientRect();
        const origin = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        const ratio = zoom / pinch.view.zoom;
        show({ zoom,
          x: center.x - origin.x - (pinch.center.x - origin.x - pinch.view.x) * ratio,
          y: center.y - origin.y - (pinch.center.y - origin.y - pinch.view.y) * ratio });
      } else if (event.touches.length === 1 && drag && current.current.zoom > 1) {
        event.preventDefault(); event.stopPropagation();
        const next = point(event.touches[0]);
        show({ zoom: drag.view.zoom, x: drag.view.x + next.x - drag.from.x, y: drag.view.y + next.y - drag.from.y });
      }
    };
    const end = (event: TouchEvent) => {
      if (pinch && event.touches.length === 1 && current.current.zoom > 1)
        drag = { view: current.current, from: point(event.touches[0]) };
      else if (!event.touches.length) reset();
      pinch = undefined;
    };
    const mouseDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.button !== 0 || current.current.zoom <= 1) return;
      pointer = event.pointerId;
      drag = { view: current.current, from: { x: event.clientX, y: event.clientY } };
      el.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    const mouseMove = (event: PointerEvent) => {
      if (pointer !== event.pointerId || !drag) return;
      show({ zoom: drag.view.zoom, x: drag.view.x + event.clientX - drag.from.x, y: drag.view.y + event.clientY - drag.from.y });
    };
    const resetMouse = (event: PointerEvent) => { if (pointer === event.pointerId) reset(); };
    const resize = new ResizeObserver(() => show(current.current));
    resize.observe(el);
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end); el.addEventListener("touchcancel", reset);
    el.addEventListener("pointerdown", mouseDown); el.addEventListener("pointermove", mouseMove);
    el.addEventListener("pointerup", resetMouse); el.addEventListener("pointercancel", resetMouse); el.addEventListener("lostpointercapture", resetMouse);
    return () => {
      cancelFrame(paint);unsubscribe();value.destroy();visual.current=null;visualPaint.current=null;
      resize.disconnect();
      el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", reset);
      el.removeEventListener("pointerdown", mouseDown); el.removeEventListener("pointermove", mouseMove);
      el.removeEventListener("pointerup", resetMouse); el.removeEventListener("pointercancel", resetMouse); el.removeEventListener("lostpointercapture", resetMouse);
    };
  }, []);
  const changeZoom = (zoom: number) => {
    const next = Math.max(1, Math.min(4, zoom));
    const ratio = next / current.current.zoom;
    // Printed labels are laid out from the top of the sheet. Zoom the first
    // button press toward the top, rather than magnifying blank page center.
    const y = current.current.zoom === 1 && next > 1 && stage.current
      ? stage.current.clientHeight * (next - 1) / 2 : current.current.y * ratio;
    show({ zoom: next, x: current.current.x * ratio, y },true);
  };
  return <div className="print-zoom">
    <div className="print-zoom-controls" aria-label="プレビューの拡大・縮小" role="group">
      <Button type="button" size="icon" variant="outline" aria-label="縮小" disabled={view.zoom<=1} onClick={()=>changeZoom(current.current.zoom-.5)}><Minus size={20}/></Button>
      <output ref={zoomOutput} aria-live="polite" aria-label="表示倍率">{Math.round(view.zoom*100)}%</output>
      <Button type="button" size="icon" variant="outline" aria-label="拡大" disabled={view.zoom>=4} onClick={()=>changeZoom(current.current.zoom+.5)}><Plus size={20}/></Button>
      <Button type="button" variant="ghost" disabled={view.zoom<=1} onClick={()=>show(initial,true)}><RotateCcw size={16}/>元に戻す</Button>
    </div>
    <small className="print-zoom-note">指でつまむか、＋／−で拡大・縮小できます。拡大中はドラッグで移動できます（印刷倍率は変わりません）。</small>
    <div id="sheets" className="print-zoom-stage" ref={stage}
      aria-label="用紙プレビュー" role="region" tabIndex={0}
      onKeyDown={event=>{
        const delta: Record<string, Point> = { ArrowUp:{x:0,y:40}, ArrowDown:{x:0,y:-40}, ArrowLeft:{x:40,y:0}, ArrowRight:{x:-40,y:0}};
        const move = delta[event.key];
        if (move && current.current.zoom>1) { event.preventDefault(); const v=current.current;show({ zoom:v.zoom, x:v.x+move.x, y:v.y+move.y },true); }
        if (event.key==="Escape" && current.current.zoom>1) { event.preventDefault(); show(initial,true); }
      }}>
      <SkeletonImage width={width} height={height} src={url} alt={"プレビュー " + (index + 1)} draggable={false}
 data-jpeg={jpeg?"":undefined}/>
    </div>
  </div>;
}
