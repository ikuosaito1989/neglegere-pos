import { centerHit, sharpen } from "./scan";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
const ready = prepareZXingModule({
  overrides: { locateFile: () => "/reader.wasm" },
  fireImmediately: true,
});
self.onmessage = async ({ data }: { data: ImageData }) => {
  try {
    await ready;
    const start = performance.now();
    let hits = await readBarcodes(data, {
      formats: ["QRCode", "EAN13", "EAN8", "Code128", "UPCA"],
      maxNumberOfSymbols: 12,
      tryHarder: true,
    });
    if (!hits.length) {
      sharpen(data);
      hits = await readBarcodes(data, {
        formats: ["QRCode"],
        tryHarder: true,
        maxNumberOfSymbols: 12,
      });
    }
    const hit = centerHit(hits, data.width, data.height);
    const code = hit === null ? null : hit?.text;
    const corners = hit ? Object.values(hit.position) : [];
    const xs = corners.map((p) => (100 * p.x) / data.width),
      ys = corners.map((p) => (100 * p.y) / data.height);
    const box = hit
      ? {
          left: Math.min(...xs) + "%",
          top: Math.min(...ys) + "%",
          width: Math.max(...xs) - Math.min(...xs) + "%",
          height: Math.max(...ys) - Math.min(...ys) + "%",
        }
      : undefined;
    self.postMessage({
      code,
      box,
      single: hits.length === 1 ? hits[0].text : undefined,
      ms: performance.now() - start,
    });
  } catch {
    self.postMessage({ error: true });
  }
};
