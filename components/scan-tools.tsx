import { useState } from "react";
import {
  Image as Photo,
  Zap,
  ZapOff,
  TriangleAlert,
  QrCode,
} from "lucide-react";
import QR from "qrcode";
import type { Product } from "../lib/db";
import { yen } from "../lib/store";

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

export async function fromPhoto(file: File) {
  const image = await createImageBitmap(file);
  const c = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  c.width = image.width * scale;
  c.height = image.height * scale;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0, c.width, c.height);
  image.close();
  const worker = new Worker("/reader.js");
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      worker.onerror = reject;
      worker.onmessage = ({ data }) =>
        data.error ? reject() : resolve(data.single);
      worker.postMessage(ctx.getImageData(0, 0, c.width, c.height));
    });
  } finally {
    worker.terminate();
  }
}

export function ScanTools({
  lit,
  onLight,
  onFile,
}: {
  lit: boolean;
  onLight: () => void;
  onFile: (file: File) => void;
}) {
  return (
    <div className="scanTools">
      <label aria-label="写真から読み取る">
        <Photo fill="black" color="white" size={30} />
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onFile(file);
          }}
        />
      </label>
      <button aria-label="ライト" aria-pressed={lit} onClick={onLight}>
        {lit ? <Zap fill="currentColor" /> : <ZapOff />}
      </button>
    </div>
  );
}

export function ScanSheet({
  detail,
  confirm,
  products,
  close,
}: {
  detail: string | Product;
  confirm: (product: Product) => void;
  products: Product[];
  close: () => void;
}) {
  const [qr, setQR] = useState("");
  return (
    <div className="scanBackdrop">
      <div
        className="scanSheet"
        role="dialog"
        aria-modal="true"
        aria-label="スキャン結果"
      >
        {typeof detail !== "string" ? (
          <>
            <h2>{detail.name}</h2>
            <strong className="text-3xl">{yen(detail.price)}</strong>
            {detail.stock !== null && <p>在庫 {detail.stock} 点</p>}
            <button onClick={() => confirm(detail)}>カートに入れる</button>
          </>
        ) : detail === "products" ? (
          <>
            <QrCode size={32} />
            <h2>商品コードを表示</h2>
            {products.length ? (
              <select
                aria-label="表示する商品"
                defaultValue=""
                onChange={async (e) => {
                  const code = e.target.value;
                  setQR(await QR.toDataURL(code, { scale: 10, margin: 4 }));
                }}
              >
                <option value="" disabled>
                  商品を選択
                </option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}　{yen(p.price)}
                  </option>
                ))}
              </select>
            ) : (
              <p>登録済みの商品がありません</p>
            )}
            {qr && <img alt="商品QR" src={qr} />}
          </>
        ) : detail === "busy" ? (
          <h2>写真を確認中…</h2>
        ) : (
          <>
            <TriangleAlert size={62} color="#ec8237" strokeWidth={1.4} />
            <h2>{detail}</h2>
            <p>別のコードで再度お試しください</p>
          </>
        )}
        <button onClick={close}>
          {typeof detail === "string" ? "閉じる" : "キャンセル"}
        </button>
      </div>
    </div>
  );
}
