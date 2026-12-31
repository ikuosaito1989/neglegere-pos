import type { ScannedCode } from "./product-code";

// The WebView uses the OS file chooser and camera permission dialog.
// Keep one decoder and original camera constraints across Web and native.
export const openCamera = (constraints: MediaStreamConstraints) =>
  navigator.mediaDevices.getUserMedia(constraints);
export const codeReader = () => new Worker("/reader.js");

export async function toggleLight(video: HTMLVideoElement, on: boolean) {
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
  if (
    !track ||
    !(track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean })
      .torch
  )
    throw Error();
  await track.applyConstraints({
    advanced: [{ torch: on } as MediaTrackConstraintSet],
  });
}

export async function readCodePhoto(file: File) {
  const image = await createImageBitmap(file);
  const c = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  c.width = image.width * scale;
  c.height = image.height * scale;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0, c.width, c.height);
  image.close();
  const worker = codeReader();
  try {
    return await new Promise<ScannedCode | undefined>((resolve, reject) => {
      worker.onerror = reject;
      worker.onmessage = ({ data }) =>
        data.error
          ? reject()
          : resolve(
              data.single
                ? { code: data.single, format: data.singleFormat ?? "QRCode" }
                : undefined,
            );
      worker.postMessage(ctx.getImageData(0, 0, c.width, c.height));
    });
  } finally {
    worker.terminate();
  }
}

export async function fromPhoto(file: File) {
  const result = await readCodePhoto(file);
  return result?.format.startsWith("QR") ? result.code : undefined;
}
