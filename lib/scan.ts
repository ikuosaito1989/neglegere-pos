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
export function centerHit(hits: Hit[], width: number, height: number) {
  const targets = hits.filter((hit) => {
    const corners = Object.values(hit.position);
    const x = corners.reduce((sum, p) => sum + p.x, 0) / 4;
    const y = corners.reduce((sum, p) => sum + p.y, 0) / 4;
    return (
      Math.abs(x - width / 2) <= width * 0.22 &&
      Math.abs(y - height / 2) <= height * 0.22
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
