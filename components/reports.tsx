import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { backup, restore } from "../lib/backup";
import { cancel, day, summarize } from "../lib/sales";
import { download, fail, notify, usePOS, yen } from "../lib/store";
import { exportRows } from "../lib/csv";
import { Button } from "./button";
export function Reports() {
  const [mode, set] = useState("日別");
  const result = useLiveQuery(() =>
    db.transaction("r", db.sales, db.saleItems, async () => ({
      currentDay: day(Date.now()),
      sales: await db.sales.orderBy("createdAt").reverse().toArray(),
      items: await db.saleItems.toArray(),
    })),
  );
  if (!result) return null;
  const { sales, items } = result;
  const today = sales.filter(
    (s) => !s.void && day(s.createdAt) === result.currentDay,
  );
  return (
    <div className="split">
      <section>
        <h2>本日の売上</h2>
        <div className="between">
          <strong className="total">
            {yen(today.reduce((a, b) => a + b.total, 0))}
          </strong>
          {today.length} 件
        </div>
        <select
          aria-label="集計方法"
          value={mode}
          onChange={(e) => set(e.target.value)}
        >
          {["日別", "月別", "商品別", "支払い別"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        {summarize(sales, items, mode).map((r, i) => (
          <div key={i} className="line">
            <b className="flex-1">{r.label}</b>
            <small>{r.count} 点</small>
            <b>{yen(r.value)}</b>
          </div>
        ))}
        <Button
          variant="outline"
          disabled={!sales.length}
          onClick={() =>
            exportRows(
              sales.flatMap((s) =>
                items
                  .filter((l) => l.saleId === s.id)
                  .map((l) => ({
                    会計ID: s.id,
                    日時: new Date(s.createdAt).toLocaleString("ja-JP"),
                    状態: s.void ? "取消" : "完了",
                    支払い: s.method,
                    商品ID: l.productId,
                    商品名: l.name,
                    単価: l.price,
                    数量: l.quantity,
                    値引: l.price * l.quantity - l.net,
                    売上: l.net,
                  })),
              ),
              "売上",
            )
          }
        >
          売上CSVを保存
        </Button>
      </section>
      <section>
        <h2>売上履歴</h2>
        {!sales.length && <p>会計を完了すると履歴が表示されます。</p>}
        {sales.map((s) => (
          <details key={s.id}>
            <summary>
              {new Date(s.createdAt).toLocaleString("ja-JP")}　{yen(s.total)}{" "}
              {s.void ? "取消済み" : ""}
            </summary>
            {items
              .filter((x) => x.saleId === s.id)
              .map((l) => (
                <div key={l.id} className="line">
                  {l.name} × {l.quantity}
                  <b>{yen(l.price)} / 点</b>
                </div>
              ))}
            <p>
              {s.method} ・ 値引き {yen(s.discount)} ・ 預かり {yen(s.paid)}
            </p>
            {!s.void && (
              <Button
                className="danger"
                variant="ghost"
                onClick={() => {
                  if (
                    confirm(
                      "会計を取り消し、在庫を戻しますか？ 削除済みの在庫商品は再登録されます。",
                    )
                  )
                    cancel(s.id)
                      .then(() => notify("取り消しました"))
                      .catch(fail);
                }}
              >
                会計取消
              </Button>
            )}
          </details>
        ))}
      </section>
    </div>
  );
}
export function Preferences({ status }: { status: string }) {
  return (
    <div className="split">
      <section>
        <h2>端末とオフライン</h2>
        <b>{status}</b>
        <p>
          準備完了後、ホーム画面に追加してご利用ください。データはこのブラウザに保存されます。削除に備えて定期的にバックアップしてください。
        </p>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              notify(
                (await navigator.storage.persist())
                  ? "永続保存が有効です"
                  : "許可されませんでした",
              );
            } catch {
              notify("この端末は未対応です");
            }
          }}
        >
          永続ストレージを要求
        </Button>
      </section>
      <section>
        <h2>バックアップ</h2>
        <Button
          onClick={() =>
            backup()
              .then((data) =>
                download(
                  new Blob([data], { type: "application/json" }),
                  "POS-" + day(Date.now()) + ".json",
                ),
              )
              .catch(fail)
          }
        >
          全データを保存
        </Button>
        <label>
          ファイルから復元
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                if (
                  await restore(await file.text(), () =>
                    confirm(
                      "現在の全データとカートを置き換えます。復元しますか？",
                    ),
                  )
                ) {
                  usePOS.setState({ cart: [], id: "", discount: "" });
                  notify("復元しました");
                }
              } catch {
                notify(
                  "復元できません。形式・バージョン・空き容量を確認してください",
                );
              }
            }}
          />
        </label>
      </section>
      <section>
        <h2>お問い合わせ・運営</h2>
        <div className="settings-links">
          <a
            href="https://neglegere.com/contact"
            target="_blank"
            rel="noopener noreferrer"
          >
            お問い合わせ
          </a>
          <a
            href="https://festive-yonath-a04e1e.netlify.app/"
            target="_blank"
            rel="noopener noreferrer"
          >
            運営
          </a>
        </div>
      </section>
    </div>
  );
}
