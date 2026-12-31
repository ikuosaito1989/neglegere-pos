import { RequiredMark } from "./required-field";
import { useState, type ReactNode } from "react";
import { ClearableInput } from "./clearable-input";
import type { Product } from "../lib/db";
import { maxProductMemoLength, productMargins } from "../lib/product-details";

const percent = (value: number | null | undefined) => value == null
  ? "—" : value.toLocaleString("ja-JP", { maximumFractionDigits: 1 }) + "％";

export function ProductPriceFields({ product, edit, details, codeFields, taxField, taxNotice }: {
  product: Product; edit: boolean; details: boolean; codeFields: ReactNode; taxField: ReactNode; taxNotice?: ReactNode;
}) {
  const [price, setPrice] = useState(edit || product.price ? String(product.price) : "");
  const [cost, setCost] = useState(product.cost == null ? "" : String(product.cost));
  const margins = /^[0-9]{1,8}$/.test(price) && /^[0-9]{1,8}$/.test(cost)
    ? productMargins(Number(price), Number(cost)) : undefined;
  return <>
    <label>価格（円） <RequiredMark />
      <ClearableInput name="price" required inputMode="numeric" pattern="[0-9]{1,8}" placeholder="0"
        value={price} onValueChange={setPrice} />
    </label>
    {codeFields}
    <div className="product-tax-stock">
      {taxField}
      <label><span>在庫数 {product.stock !== null && <RequiredMark />}</span>
        <ClearableInput name="stock" required={product.stock !== null} disabled={product.stock === null} inputMode="numeric" pattern="[0-9]{1,8}"
          defaultValue={product.stock ?? 1} />
      </label>
      {taxNotice}
    </div>
    {details && <>
      <label>原価（仕入れ・材料費／円）
        <ClearableInput name="cost" inputMode="numeric" pattern="[0-9]{1,8}" placeholder="未設定"
          value={cost} onValueChange={setCost} />
        <small>販売価格と同じく税込の金額を入力します。空欄でも登録できます。</small>
      </label>
      {cost === "" ? <small>原価の割合・利益の目安：未設定</small> : margins && <div className="product-margin-summary" aria-live="polite">
        <div><small>原価率</small><b>{percent(margins.costRate)}</b></div>
        <div><small>粗利（売値と原価の差）</small><b>{margins.gross.toLocaleString("ja-JP")}円</b></div>
        <div><small>粗利の割合</small><b>{percent(margins.grossRate)}</b></div>
        <small>税込販売価格と税込原価の差額・割合です。会計上の税抜粗利とは異なる場合があります。</small>
      </div>}
    </>}
  </>;
}

export function ProductMemoField({ initial = "" }: {initial?: string}) {
  const [memo, setMemo] = useState(initial);
  const length = [...memo].length;
  return <label>メモ
    <textarea name="memo" rows={3} className="product-memo" value={memo} placeholder="商品の補足や管理用メモ"
      onChange={event => {
        const value = event.target.value;
        setMemo(value);
        event.target.setCustomValidity([...value].length <= maxProductMemoLength ? "" : "メモは300文字以内にしてください");
      }} />
    <small className={length > maxProductMemoLength ? "danger" : undefined}>{length}/{maxProductMemoLength}（改行・絵文字可）</small>
  </label>;
}
