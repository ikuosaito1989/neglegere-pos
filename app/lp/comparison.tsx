import { Tag, ReceiptText, UserRoundCheck, ScanLine, ChartNoAxesCombined, Package, Smartphone, Plus } from "lucide-react";

// Free-plan capabilities under the same smartphone-only conditions.
// Source links are attached to the anonymous columns rather than marketing names.
const rows = [
  { label: "値札PDF・画像", detail: "値札PDF・画像作成", icon: Tag, supported: [true,false,false,false,false] },
  { label: "領収書PDF", detail: "領収書PDF発行", icon: ReceiptText, supported: [true,false,false,false,false] },
  { label: "登録不要※", detail: "登録不要（単独利用時）", icon: UserRoundCheck, supported: [true,false,false,false,false] },
  { label: "商品スキャン", detail: "スマホカメラで商品スキャン会計", icon: ScanLine, supported: [true,false,true,true,false] },
  { label: "会計・売上", detail: "会計・売上管理", icon: ChartNoAxesCombined, supported: [true,true,true,true,true] },
  { label: "在庫管理", detail: "基本在庫管理", icon: Package, supported: [true,true,true,true,true] },
  { label: "iOS・Android", detail: "iPhone・Android両対応", icon: Smartphone, supported: [true,false,false,true,false] }
] as const;
const sourceGroups = [
  { name:"A社", reason:"会計の商品スキャンは外付け機器の案内（入荷時のカメラ読取は別機能）。値札はPCとラベルプリンター、領収書は対応プリンターを使う案内。",
    links:[["商品スキャン","https://faq.airregi.jp/hc/ja/articles/203132664"],["値札","https://faq.airregi.jp/hc/ja/articles/203358640"],["領収書","https://faq.airregi.jp/hc/ja/articles/202860694"]] },
  { name:"B社", reason:"無料のiOSカメラ読取に対応。値札はCSVとラベルプリンター、紙の領収書はプリンターを使う案内。",
    links:[["商品スキャン","https://help.smaregi.jp/hc/ja/articles/360052835994"],["値札","https://help.smaregi.jp/hc/ja/articles/236381587"],["その他の対応条件","https://help.smaregi.jp/hc/ja/articles/360042986174"]] },
  { name:"C社", reason:"内蔵カメラで読取対応。値札作成は有料機能の案内、日本向け領収書発行は紙の対応プリンターを使う案内。",
    links:[["商品スキャン","https://squareup.com/help/jp/ja/article/5143-bar-code-scanners-with-square-point-of-sale"],["値札","https://squareup.com/jp/ja/point-of-sale/retail/features/barcode-system"],["領収書","https://squareup.com/help/jp/ja/article/6289-jp-only-print-formal-receipts"]] },
  { name:"D社", reason:"無料プランに商品スキャン会計は含まれない。値札はCSV・外部アプリ、領収書はiPadと対応プリンターを使う案内。",
    links:[["料金・商品スキャン","https://stores.fun/regi/pricing"],["値札","https://regi-faq.stores.jp/hc/ja/articles/17956405300505"],["領収書","https://regi-faq.stores.jp/hc/ja/articles/8959241429785"]] }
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
      <summary>比較条件・調査根拠<Plus size={17} aria-hidden="true"/></summary>
      <div className="lp-comparison-sources">
        <p>2026年12月29日時点の各社公式案内をもとに比較。比較条件は手持ちのスマートフォン、基本機能の月額0円、レジ専用機器なしでの利用です。他社の実機検証は行っていません。無料条件外の有料プラン・外付け機器・外部アプリ、メール等の代替手段は比較に含めていません。</p>
        <p>値札・領収書はレジ本体で完成したPDF・画像を直接出力できるかを比較。紙への印刷費、通信費、決済サービス利用料は別途発生する場合があります。登録不要は「ぽす」の端末内店舗を一人で使う場合です。共有店舗はログイン・招待が必要です。</p>
        <p>「×」は、すべてのプランに機能が存在しないという意味ではありません。各社の最新情報は次の公式案内をご確認ください。</p>
        <ul>{sourceGroups.map(group=><li key={group.name}><strong>{group.name}</strong><p>{group.reason}</p><div>{group.links.map(([label,url])=><a key={url} href={url} target="_blank" rel="noopener noreferrer">{label}の公式案内 ↗</a>)}</div></li>)}</ul>
      </div>
    </details>
  </div>;
}
