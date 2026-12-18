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
      Math.abs(x - width / 2) <= width * 0.13 &&
      Math.abs(y - height / 2) <= height * 0.13
    );
  });
  return targets.length > 1 ? null : targets[0];
}
export function centered(hits: Hit[], width: number, height: number) {
  const hit = centerHit(hits, width, height);
  return hit === null ? null : hit?.text;
}

// One addition per presentation, even if the decoder alternates between IDs.
export class ScanGate {
  locked = false;
  private candidate = "";
  private since = 0;
  private clearSince: number | undefined;
  private previous = -Infinity;
  sample(code: string | null | undefined, now: number) {
    if (now - this.previous > 350) {
      this.candidate = "";
      this.clearSince = undefined;
    }
    this.previous = now;
    if (this.locked) {
      if (code !== undefined) this.clearSince = undefined;
      else {
        this.clearSince ??= now;
        if (now - this.clearSince >= 700) {
          this.locked = false;
          this.clearSince = undefined;
        }
      }
      return;
    }
    if (!code || code !== this.candidate) {
      this.candidate = code ?? "";
      this.since = now;
      return;
    }
    if (now - this.since < 120) return;
    this.locked = true;
    this.candidate = "";
    return code;
  }
}
