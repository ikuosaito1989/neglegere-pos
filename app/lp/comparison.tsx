import { Tag, ReceiptText, UserRoundCheck, ScanLine, ChartNoAxesCombined, Package, Smartphone, Plus } from "lucide-react";

// Free-plan capabilities under the same smartphone-only conditions.
// Public comparison columns are anonymous; publish shared comparison conditions only.
const rows = [
  { label: "値札PDF・画像", detail: "値札PDF・画像作成", icon: Tag, supported: [true,false,false,false,false] },
  { label: "領収書PDF", detail: "領収書PDF発行", icon: ReceiptText, supported: [true,false,false,false,false] },
  { label: "登録不要※", detail: "登録不要（単独利用時）", icon: UserRoundCheck, supported: [true,false,false,false,false] },
  { label: "商品スキャン", detail: "スマホカメラで商品スキャン会計", icon: ScanLine, supported: [true,false,true,true,false] },
  { label: "会計・売上", detail: "会計・売上管理", icon: ChartNoAxesCombined, supported: [true,true,true,true,true] },
  { label: "在庫管理", detail: "基本在庫管理", icon: Package, supported: [true,true,true,true,true] },
  { label: "iOS・Android", detail: "iPhone・Android両対応", icon: Smartphone, supported: [true,false,false,true,false] }
] as const;
export function FreeFeatureComparison(){
  return <div className="lp-free-comparison" aria-labelledby="lp-free-comparison-title">
    <h3 id="lp-free-comparison-title">無料で、ここまで。</h3>
    <ul className="lp-comparison-conditions" aria-label="比較条件">
      <li>手持ちのスマホ</li><li>月額0円</li><li>専用機器なし</li>
    </ul>
    <div className="lp-comparison-table-wrap">
      <table className="lp-comparison-table" aria-describedby="lp-comparison-legend">
        <caption className="sr-only">無料プランのスマホレジ機能比較</caption>
        <colgroup><col className="lp-comparison-feature-col"/><col span={5}/></colgroup>
        <thead><tr><th scope="col">無料機能</th>{["ぽす","A社","B社","C社","D社"].map(name=><th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{rows.map(({label,detail,icon:Icon,supported})=><tr key={label}>
          <th scope="row"><span className="lp-comparison-feature"><Icon size={18} aria-hidden="true"/><span><span aria-hidden="true">{label}</span><span className="sr-only">{detail}</span></span></span></th>
          {supported.map((yes,index)=><td key={index} data-supported={yes}><span aria-hidden="true">{yes?"○":"×"}</span><span className="sr-only">{yes?"対応":"比較条件内では不可"}</span></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p id="lp-comparison-legend" className="lp-comparison-legend">○ 対応　× 比較条件内では不可　※ 単独利用時</p>
    <details className="lp-comparison-details">
      <summary>比較条件<Plus size={17} aria-hidden="true"/></summary>
      <div className="lp-comparison-notes">
        <p>2026年12月29日時点の各社公式案内をもとに比較。比較条件は手持ちのスマートフォン、基本機能の月額0円、レジ専用機器なしでの利用です。他社の実機検証は行っていません。無料条件外の有料プラン・外付け機器・外部アプリ、メール等の代替手段は比較に含めていません。</p>
        <p>値札・領収書はレジ本体で完成したPDF・画像を直接出力できるかを比較。紙への印刷費、通信費、決済サービス利用料は別途発生する場合があります。登録不要は「ぽす」の端末内店舗を一人で使う場合です。共有店舗はログイン・招待が必要です。</p>
        <p>「×」は、すべてのプランに機能が存在しないという意味ではありません。</p>
      </div>
    </details>
  </div>;
}
