import { getCloudflareContext } from "@opennextjs/cloudflare";

// The current and legacy LP links serve the same 16:9 CM. Never use the request path
// as a binding lookup: this route is only for the published video URLs.
const source = "/lp/pos-story-78-rev13.mp4";
// The ASSETS binding can omit Content-Length for streamed assets.
// Keep the fallback paired with this versioned file (checked in landing.spec).
const sourceBytes = 11_219_548;

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return { start, end };
}

// Skip to the requested offset without buffering the whole MP4 per viewer.
function segment(body: ReadableStream<Uint8Array>, start: number, end: number) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (offset <= end) {
        const { done, value } = await reader.read();
        if (done) throw new Error("Incomplete LP video");
        const from = Math.max(0, start - offset);
        const to = Math.min(value.byteLength, end + 1 - offset);
        offset += value.byteLength;
        if (from >= to) continue;
        controller.enqueue(value.subarray(from, to));
        if (offset > end) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!["cm-78-r13-16x9.mp4", "cm-78-r13-9x16.mp4", "cm-78-16x9.mp4", "cm-78-9x16.mp4", "cm-16x9.mp4", "cm-9x16.mp4"].includes(file)) {
    return new Response(null, { status: 404 });
  }

  let assets: CloudflareEnv["ASSETS"];
  try {
    assets = getCloudflareContext().env.ASSETS;
  } catch {
    // next dev / next start serve byte ranges directly from public/.
    return new Response(null, { status: 307, headers: { Location: source } });
  }
  if (!assets) return new Response(null, { status: 503 });

  const asset: Response = await assets.fetch(new URL(source, request.url).href);
  if (asset.status !== 200 || !asset.body) return asset;
  const size = Number(asset.headers.get("Content-Length") ?? sourceBytes);
  if (!Number.isSafeInteger(size) || size <= 0) return asset;

  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Content-Length": String(size),
    "Cache-Control": "private, max-age=0, must-revalidate",
  });
  const etag = asset.headers.get("ETag");
  if (etag) headers.set("ETag", etag);
  if (request.method === "HEAD") {
    await asset.body.cancel();
    return new Response(null, { headers });
  }

  const ifRange = request.headers.get("If-Range");
  const range = (!ifRange || ifRange === etag)
    ? byteRange(request.headers.get("Range") ?? "", size) : null;
  if (!range) return new Response(asset.body, { headers });

  const { start, end } = range;
  if (start > end) {
    await asset.body.cancel();
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size, "Accept-Ranges": "bytes" },
    });
  }
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  headers.set("Content-Length", String(end - start + 1));
  const stream = start === 0 && end === size - 1 ? asset.body : segment(asset.body, start, end);
  return new Response(stream, { status: 206, headers });
}

export const HEAD = GET;
