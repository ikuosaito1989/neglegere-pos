// Required text stays available to screen readers through the native required
// attribute (or aria-required for fields validated by the existing application).
export function RequiredMark() {
  return <span className="required-mark" aria-hidden="true">＊</span>;
}

export function RequiredLegend() {
  return <p className="required-legend"><span className="required-mark" aria-hidden="true">＊</span><span className="sr-only">アスタリスク</span> は入力必須</p>;
}
