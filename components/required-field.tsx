// Required text stays available to screen readers through the native required
// attribute (or aria-required for fields validated by the existing application).
export function RequiredMark() {
  return <span className="required-mark" aria-hidden="true" />;
}

export function ActionReason({id,reason}:{id:string;reason?:string|false|null}){
  return reason?<small id={id} role="status" className="muted action-reason" style={{display:"block"}}>{reason}</small>:null;
}

export function RequiredLegend() {
  return <p className="required-legend"><RequiredMark/><span className="sr-only">アスタリスク</span> は入力必須</p>;
}
