// Map the on-screen guide back through object-fit: cover (centered).
export function scanArea(video: DOMRect, guide: DOMRect, w: number, h: number) {
  const scale = Math.max(video.width / w, video.height / h);
  return {
    x: (w - video.width / scale) / 2 + (guide.left - video.left) / scale,
    y: (h - video.height / scale) / 2 + (guide.top - video.top) / scale,
    width: guide.width / scale,
    height: guide.height / scale,
  };
}
type Hit = {
  text: string;
  position: Record<
    "topLeft" | "topRight" | "bottomLeft" | "bottomRight",
    { x: number; y: number }
  >;
};
export function centerHit<T extends Hit>(hits: T[], width: number, height: number) {
  const targets = hits.filter((hit) => {
    const corners = Object.values(hit.position);
    const x = corners.reduce((sum, p) => sum + p.x, 0) / 4;
    const y = corners.reduce((sum, p) => sum + p.y, 0) / 4;
    return (
      Math.abs(x - width / 2) <= Math.min(width, height) * 0.22 &&
      Math.abs(y - height / 2) <= Math.min(width, height) * 0.22
    );
  });
  return targets.length > 1 ? null : targets[0];
}
export function centered(hits: Hit[], width: number, height: number) {
  const hit = centerHit(hits, width, height);
  return hit === null ? null : hit?.text;
}

// Only suppress the last code. Adjacent labels may never leave a blank frame.
export class ScanGate {
  private last?: string;
  get locked() {
    return this.last !== undefined;
  }

  private clearSince: number | undefined;
  private previous = -Infinity;
  sample(code: string | null | undefined, now: number) {
    if (now - this.previous > 350) {
      this.clearSince = undefined;
    }
    this.previous = now;
    if (this.locked && (!code || code === this.last)) {
      if (code !== undefined) this.clearSince = undefined;
      else {
        this.clearSince ??= now;
        if (now - this.clearSince >= 700) {
          this.last = undefined;
          this.clearSince = undefined;
        }
      }
      return;
    }
    if (!code) return;
    this.last = code;
    this.clearSince = undefined;
    return code;
  }
}

// Recover module edges softened by autofocus, only on a failed first pass.
export function sharpen({
  data,
  width: w,
  height: h,
}: Pick<ImageData, "data" | "width" | "height">) {
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4 + 1];
  for (let y = 2; y < h - 2; y++)
    for (let i = y * w + 2; i < (y + 1) * w - 2; i++) {
      const mean =
        (gray[i - 2] + gray[i + 2] + gray[i - 2 * w] + gray[i + 2 * w]) / 4;
      data[4 * i] =
        data[4 * i + 1] =
        data[4 * i + 2] =
          gray[i] + 2 * (gray[i] - mean);
    }
}

// Local threshold for dim labels and uneven shadows. Integral sums keep
// each neighborhood lookup constant-time regardless of the camera resolution.
export function threshold({
  width: w,
  height: h,
  data,
}: Pick<ImageData, "width" | "height" | "data">) {
  const stride = w + 1;
  const sums = new Int32Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[(y * w + x) * 4 + 1];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const r = Math.max(4, Math.round(Math.min(w, h) / 30));
  for (let y = r; y < h - r; y++)
    for (let x = r; x < w - r; x++) {
      const a = (y - r) * stride + x - r,
        b = a + 2 * r * stride,
        k = (y * w + x) * 4;
      const mean =
        (sums[b + 2 * r] - sums[b] - sums[a + 2 * r] + sums[a]) / (4 * r * r);
      data[k] = data[k + 1] = data[k + 2] = data[k + 1] < mean - 3 ? 0 : 255;
    }
}
