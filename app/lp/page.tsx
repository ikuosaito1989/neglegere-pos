import { Fragment } from "react";
import { LegalLinks } from "../../components/legal-links";
import type { Metadata, Viewport } from "next";
import Image from "next/image";
import {
  ArrowRight, Barcode, Check, ChevronDown, Wallet,
  ClipboardList, Printer, ScanLine, Smartphone, Users, WifiOff, ImageIcon, ReceiptText, Percent,
  UserRoundCheck, Cloud, KeyRound, LockKeyhole, ShieldCheck, Globe, House, FileSpreadsheet, BookOpen,
} from "lucide-react";
import { Logo } from "../../components/logo";
import "./landing.css";
import { PromoVideo } from "./promo-video";
import { ScanDemo } from "./scan-demo";
import { FreeFeatureComparison } from "./comparison";

const title = "無料POSレジなら neglegere ぽす｜スマホで会計・値札作成・売上管理";
const description = "フリマ、学園祭、小さなお店に。スマホだけでQR・バーコード会計、商品・在庫管理、値札印刷、売上集計。ひとりなら登録不要。複数人でも使える無料のスマホレジです。";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/lp" },
  openGraph: {
    title, description, url: "/lp", siteName: "neglegere POS", locale: "ja_JP", type: "website",
    images: [{url:"/lp/ogp-v1.jpg",width:1200,height:630,alt:"無料のスマホレジ「ぽす」 スマホひとつで、今日からお店。"}],
  },
  twitter: { card:"summary_large_image", title, description, images:["/lp/ogp-v1.jpg"] },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, maximumScale: 5, userScalable: true,
  themeColor: "#f7f4eb", viewportFit: "cover",
};

function Start({light = false, children = "無料ではじめる"}:{light?:boolean;children?:React.ReactNode}) {
  // Full navigation lets POS initialize its app-specific PWA and input handlers afresh.
  // eslint-disable-next-line @next/next/no-html-link-for-pages
  return <a href="/" className={"lp-cta"+(light?" lp-cta-light":"")}>{children}<ArrowRight size={21} aria-hidden="true"/></a>;
}

const features = [
  {index:"01",icon:ScanLine,title:"読み取って、すぐ会計。",description:"スマホのカメラでQRコードやバーコードを読み取るだけ。商品をカートに入れて、金額を確認すれば会計できます。市販品のバーコードも使えます。新しい値札を印刷する必要はありません。",points:["登録済みの商品QR・バーコードに対応","商品登録・値引き・在庫管理"],screen:"register",alt:"QR・バーコードをスキャンするレジ画面"},
  {index:"02",icon:Printer,title:"値札まで、つくれる。",description:"商品ごとの会計用QRコードは画面で表示でき、必要なら価格入りの値札も自分で作成できます。シール・縦長タグ・商品一覧など、用途に合わせて印刷用データを保存。家庭やコンビニのプリンターでも使えます。",points:["A4・A3のPDF、L・2L判JPEG","ラベルやタグ、商品一覧を作成"],screen:"print",alt:"商品名・価格・QRコードの印刷プレビュー"},
  {index:"03",icon:Smartphone,title:"誰でも迷わず使える。",description:"商品が増えても、商品名・カテゴリー・コードで検索し、カテゴリーで絞り込めます。登録日・更新日・名前・価格順など、見たい順番に並べ替えられます。",points:["商品を検索・絞り込み・並べ替え","在庫管理と売上集計、CSV・PDF保存"],screen:"products",alt:"検索・カテゴリー絞り込み・並べ替えができる実際の商品一覧"},
] as const;

const faq = [
  {question:"本当に無料ですか？",answer:"はい。スマホレジ「ぽす」の基本機能は無料で利用できます。スマホからブラウザでアクセスするだけです。印刷する際の用紙・プリンターや通信料、外部の決済サービス利用料は別途必要になる場合があります。"},
  {question:"アカウント登録は必要ですか？",answer:"ひとりで端末内の店舗を使う場合は、アカウント登録不要です。複数の端末で店舗を共有する場合は、管理者がログインして共有店舗を作成し、スタッフを招待します。"},
  {question:"インターネットがなくても使えますか？",answer:"端末内の店舗は、利用前に一度オンラインで読み込んでおけばオフラインでも会計できます。共有店舗は同期済み・認証期限内の端末で一時的に会計を続け、復旧後に同期します。共有店舗の初回同期や一部の操作はオンラインが必要です。"},
  {question:"専用機器やアプリは必要ですか？",answer:"スマホのカメラとブラウザで利用できるので、専用のレジ端末は不要です。ホーム画面に追加するとアプリのように開けます。値札を紙に印刷するにはプリンター等が必要です。"},
  {question:"QR決済やクレジットカードの支払いも記録できますか？",answer:"決済事業者から提供された決済QR画像を登録して会計画面に表示できます。スマホレジ「ぽす」は会計金額や支払い方法、売上を記録するレジです。決済そのものは行いません。外部決済サービスで入金を確認してから会計を記録してください。"},
  {question:"値札を作らないと使えませんか？",answer:"いいえ。市販商品のバーコードを登録すれば、パッケージのバーコードで会計できます。独自の商品には、「ぽす」で発行した会計用QRを画面に表示したり、値札に印刷したりできます。"},
  {question:"管理者が退会すると、共有店舗はどうなりますか？",answer:"管理者が所有するすべての共有店舗を廃止し、スタッフも利用できなくなります。受付から30日後に、売上やスタッフ本人だけが読める店舗のクラウドAI履歴を含むデータの削除を開始します。先に全員へ知らせ、未同期の会計を同期し、必要な記録を保存してください。端末内店舗は残ります。"},
  {question:"端末を変更するときはどうすればよいですか？",answer:"端末内店舗のデータはブラウザ内に保存されます。端末変更・データ消去の前に、設定からバックアップを保存してください。共有店舗ではログイン・同期状態と未同期会計の有無を確認してから移行してください。"},
];

function Phone({name,alt,priority=false,caption=""}:{name:string;alt:string;priority?:boolean;caption?:string}) {
  return <figure className="lp-phone">
    <div className="lp-phone-bezel">
      <Image src={"/lp/"+name+((["product-photo","product-tax","product-emoji"].includes(name))?"-v4.webp":"-v3.webp")} alt={alt} width={780} height={1688} unoptimized priority={priority} />
    </div>
    {caption&&<figcaption>{caption}</figcaption>}
  </figure>;
}

export default function LandingPage() {
  return <div className="pos-lp">
    <a href="#lp-main" className="lp-skip">本文へ移動</a>
    <header className="lp-header">
      <div className="lp-header-inner">
        <a href="/lp/" className="lp-brand" aria-label="neglegere ぽす 紹介ページ"><Logo width={104} height={70} alt="neglegere ぽす"/></a>
        <nav aria-label="紹介ページのメニュー" className="lp-header-nav">
          <a href="#features">できること</a><a href="#usage">使い方</a><a href="#questions">よくある質問</a>
        </nav>
      </div>
    </header>
    <main id="lp-main" className="lp-main">
      <div className="lp-hero-band">
        <section className="lp-hero">
          <div className="lp-hero-content">
            <p className="lp-eyebrow">小さなお店のための、無料スマホレジ <span className="lp-beta-badge">ベータ版</span></p>
            <h1><span className="lp-title-line">スマホひとつで、</span><span className="lp-title-line">今日からお店。</span></h1>
            <p className="lp-hero-lead">バーコードで会計。値札も、売上管理も。<br/>手持ちのスマホで、ぜんぶできる。</p>
          </div>
          <div className="lp-hero-visual">
            <div className="lp-hero-phone"><Phone name="product-search" alt="スマホレジ「ぽす」の実際の商品一覧画面" priority caption="実際のアプリ画面"/></div>
            <Image className="lp-hero-photo" src="/lp/hero-shopkeeper-v1.webp" width={1097} height={1434} alt="スマートフォンを操作するエプロン姿の店員" unoptimized priority />
          </div>
          <div className="lp-hero-actions">
            <Start />
            <p className="lp-beta-note">現在はベータ版です。開発中のため、予期しない不具合が発生する場合があります。</p>
            <ul className="lp-checks"><li><Check size={17} aria-hidden="true"/>ひとりなら登録不要</li><li><Check size={17} aria-hidden="true"/>専用端末不要</li></ul>
          </div>
        </section>
      </div>
      <div className="lp-proof">
        <div><Wallet aria-hidden="true"/><span><strong>無料で使える</strong><small>はじめての販売にも</small></span></div>
        <div><Barcode aria-hidden="true"/><span><strong>QR・バーコード対応</strong><small>カメラで読み取り</small></span></div>
        <div><Printer aria-hidden="true"/><span><strong>値札を印刷</strong><small>家庭・コンビニでも</small></span></div>
        <div><Users aria-hidden="true"/><span><strong>店舗を共有</strong><small>複数人でお店番</small></span></div>
      </div>
      <section className="lp-section lp-uses">
        <div className="lp-section-heading"><p className="lp-kicker">FOR YOUR SHOP</p><h2>こんな販売に、ぴったり。</h2><p>売る場所も、スタイルも。<br/>「ぽす」なら、あなたのお店に合わせられます。</p></div>
        <div className="lp-use-grid">
          <article>
            <Image src="/lp/market-groundsheet.webp" width={1536} height={512} alt="公園のブルーシートに雑貨を並べて座る出店者" unoptimized loading="lazy"/>
            <h3><span>01</span>フリーマーケット</h3>
            <p>手作り雑貨や不用品の販売に。<br/>1日だけのお店も、気軽にはじめられます。</p>
          </article>
          <article>
            <Image src="/lp/festival-boy-girl.webp" width={1536} height={512} alt="文化祭の模擬店で接客する制服姿の生徒たち" unoptimized loading="lazy"/>
            <h3><span>02</span>学園祭・地域イベント</h3>
            <p>仲間と商品や売上を共有。<br/>複数人でスムーズにお店番。</p>
          </article>
          <article>
            <Image src="/lp/coffee-truck-scene.webp" width={768} height={512} alt="キッチンカーからコーヒーを手渡す店主" unoptimized loading="lazy"/>
            <h3><span>03</span>小さなお店・移動販売</h3>
            <p>少ない荷物で、会計から売上管理まで。<br/>キッチンカーや小さなお店にも。</p>
          </article>
        </div>
      </section>
      <section className="lp-section lp-pain" aria-label="売りたい値段で売る">
        <div className="lp-pain-panel">
          <p className="lp-kicker">YOUR PRICE, YOUR SHOP</p>
          <div className="lp-pain-body">
            <div className="lp-pain-story">
              <div className="lp-pain-bubbles">
                <p className="lp-pain-bubble">会計が面倒だし、<br/>全部100円に…</p>
                <p className="lp-pain-bubble">本当はもう少し<br/>高く売りたいのに。</p>
              </div>
              <Image className="lp-pain-person" src="/lp/market-seller-cutout-v1.webp" alt="小銭と電卓を手に会計に悩むフリーマーケットの出店者" width={1161} height={1355} unoptimized loading="lazy"/>
            </div>
            <div className="lp-pain-solution"><span className="lp-pain-arrow" aria-hidden="true">↓</span><h2><span>売りたい値段で</span><span>売れる。</span></h2><p className="lp-pain-answer">商品をピッと読み取るだけで、合計金額を自動計算。値段がバラバラでも、会計はあっという間。</p><p className="lp-pain-explanation">計算が面倒だからと、無理に値段をそろえる必要はありません。スマホレジ「ぽす」なら、一つひとつの商品を納得のいく値段で販売できます。</p></div>
          </div>
        </div>
      </section>

      <PromoVideo />
      <section className="lp-section lp-features" id="features">
        <div className="lp-section-heading"><p className="lp-kicker">FEATURES</p><h2>売ることに、<br className="lp-mobile-break"/>もっと集中できる。</h2><p>お店の準備から会計、売上の記録まで。<br/>難しい設定は必要ありません。</p></div>
        {features.map((feature,i)=><Fragment key={feature.index}><article className={"lp-feature"+(i%2?" lp-feature-reverse":"")}>
          <div className="lp-feature-content">
            <div className="lp-feature-index"><span>{feature.index}</span><feature.icon size={25} aria-hidden="true"/></div>
            <h3>{feature.title}</h3><p>{feature.description}</p>
            <ul className="lp-feature-points">{feature.points.map(point=><li key={point}><Check size={18} aria-hidden="true"/>{point}</li>)}</ul>
            {feature.screen==="print"&&<div className="lp-label-cost"><p>A4に<strong>70枚。</strong></p><p>値札1枚あたり <strong>約0.14円</strong></p><small>A4用紙・インク代を10円と仮定。小サイズ・余白5mm、荷札代別。</small></div>}
          </div>
          <div className={"lp-feature-visual lp-feature-visual-"+feature.screen}>
            {feature.screen==="print"&&<div className="lp-label-art">
              <figure className="lp-label-horizontal"><Image src="/lp/horizontal.webp" alt="「ぽす」で出力した横長のQR付き値札シール" width={720} height={360} unoptimized loading="lazy"/><figcaption>横長シール</figcaption></figure>
              <figure className="lp-label-vertical"><Image src="/lp/vertical.webp" alt="「ぽす」で出力した縦長のQR付き値札タグ" width={360} height={720} unoptimized loading="lazy"/><figcaption>縦長タグ</figcaption></figure>
              <p>実際の印刷データ（サンプル）</p>
            </div>}
            {feature.screen==="register"?<><div className="lp-register-pair"><Phone name="camera" alt="実際のスキャン画面に商品写真と値札を使用した読み取りイメージ" caption="① カメラで読み取り"/><Phone name="scan-result" alt="実際のスキャン結果画面（サンプル商品）" caption="② 商品と価格を確認"/></div><figure className="lp-payment-snippet"><div><Image src="/lp/payment-v3.webp" alt="お会計金額とお客さま向け表示の実際の画面" width={780} height={1688} unoptimized loading="lazy"/></div><figcaption>③ お支払い画面（抜粋）</figcaption></figure></>:<Phone name={feature.screen==="products"?"product-search":feature.screen} alt={feature.alt}/> }
            {feature.screen==="print"&&<figure className="lp-tag-example"><div className="lp-tag-photo"><Image className="lp-tag-scene" src="/lp/kraft-tag.webp" alt="布小物に糸で結んだクラフト荷札" width={1000} height={750} unoptimized loading="lazy"/><Image className="lp-tag-label" src="/lp/horizontal.webp" width={720} height={360} alt="実際に「ぽす」から出力したQR付き横長値札" unoptimized loading="lazy"/></div><figcaption>荷札に貼り付けたイメージ（実際の値札デザイン）</figcaption></figure>}
            {feature.screen!=="print"&&<div className="lp-screen-notes" aria-label="画面のポイント">{(feature.screen==="register"?["カメラでQR・バーコード読取","合計金額・値引きを確認"]:["商品をすぐ登録","在庫と価格を一覧で確認"]).map(note=><span key={note}><Check size={15} aria-hidden="true"/>{note}</span>)}</div>}
          </div>
          {feature.screen==="register"&&<ScanDemo />}
        </article>{feature.screen==="register"&&<section className="lp-qr-payment" aria-labelledby="lp-qr-payment-title">
        <div className="lp-qr-panel">
          <div className="lp-qr-copy">
            <p className="lp-kicker">QR PAYMENT</p>
            <p className="lp-qr-eyebrow">QR決済に対応</p>
            <h2 id="lp-qr-payment-title">いつものQR決済も、<br/>もっとスムーズに。</h2>
            <p className="lp-qr-lead">ご契約の決済サービスのQR画像を登録するだけ。お会計時にスマホの画面へ表示して、お客さまに読み取ってもらえます。</p>
            <ol className="lp-qr-steps">
              <li><span>1</span>決済QR画像を登録</li>
              <li><span>2</span>お客さまにQRを表示</li>
              <li><span>3</span>決済サービスで入金を確認して会計完了</li>
            </ol>

          </div>
          <div className="lp-qr-visual">
            <figure className="lp-qr-scene">
              <Image className="lp-qr-scene-photo" src="/lp/qr-payment-scene-v3.webp" width={1448} height={1086} alt="お店のスマホに向けてお客さまが自身のスマホでQRを読み取る手元のイメージ" unoptimized loading="lazy"/>
              <Image className="lp-qr-scene-display" src="/lp/customer-qr-v3.webp" width={780} height={1688} alt="実際のお客さま向け会計表示（サンプル）" unoptimized loading="lazy"/>
            </figure>
            <div className="lp-qr-detail"><Phone name="customer-qr" alt="お客さまから見た実際の会計金額とQR決済の全画面表示" caption="実際のお客さま向け画面"/><div><strong>お客さま向けの表示</strong><p>金額と決済QRを大きく表示。<br/>実際の画面を写真イメージに配置しています。</p></div></div>

          </div>
        </div>
      </section>}</Fragment>)}
      </section>
      <section className="lp-section lp-extras" aria-labelledby="lp-extras-title">
        <div className="lp-section-heading"><p className="lp-kicker">LITTLE DETAILS</p><h2 id="lp-extras-title">小さなお店に、<br className="lp-mobile-break"/>あるとうれしい機能。</h2><p>準備からお支払いまで、使いやすく。</p></div>
        <div className="lp-extras-grid">
          <article className="lp-extra lp-photo-custom">
            <div className="lp-extra-copy"><ImageIcon size={26} aria-hidden="true"/><h3>商品写真を、もっと魅力的に。</h3><p>好きな色も、好きな画像も。木目・大理石などのテンプレートも選べます。背景を変えるだけで、お店らしい商品写真に。</p></div>
            <div className="lp-bg-examples" aria-label="商品画像の背景変更イメージ">
              {["単色","好きな画像","テンプレート"].map((name,i)=><figure key={name}><div className={"lp-bg-example lp-bg-example-"+i}><Image src="/lp/cookie-cutout-v3.webp" alt={name+"の背景で商品の見え方を変えたイメージ"} width={768} height={512} unoptimized loading="lazy"/></div><figcaption>{name}</figcaption></figure>)}
            </div>

            <div className="lp-extra-screens"><Phone name="product-photo" alt="実際の商品写真・背景変更の設定画面" caption="写真・背景変更"/><Phone name="product-emoji" alt="商品画像として絵文字を選ぶ実際の画面" caption="絵文字の選択"/></div>

          </article>
          <article className="lp-extra"><div className="lp-extra-copy"><Percent size={26} aria-hidden="true"/><h3>商品ごとの税率。</h3><p>税込価格で登録し、税率は設定なし・10％・8％から選択。税率別の売上や内税額を確認できます。</p></div><div className="lp-extra-screens lp-extra-single"><Phone name="product-tax" alt="税率（内税）を設定する実際の商品登録画面" caption="商品登録（サンプル）"/></div><div className="lp-tax-tags" aria-label="税率の例"><span>設定なし</span><span>10％</span><span>8％</span></div></article>
          <article className="lp-extra"><div className="lp-extra-copy"><ReceiptText size={26} aria-hidden="true"/><h3>領収書の書き方も。</h3><p>決済事業者のサービスで入金を確認したら、会計を記録。領収書の見本は手書きするときの参考に。会計後は領収書を発行・印刷できます。</p></div><div className="lp-extra-screens lp-extra-single"><Phone name="receipt-demo" alt="手書き領収書の参考になる実際の見本画面" caption="領収書の見本"/></div></article>
        </div>
      </section>
      <section className="lp-section lp-team-group" aria-label="店舗を共有">
        <article className="lp-feature lp-feature-reverse lp-feature-team">
          <div className="lp-feature-content"><div className="lp-feature-index"><span>04</span><Users size={25} aria-hidden="true"/></div>
            <h3>ひとりでも、みんなでも。</h3><p>ひとりで使うなら登録不要。複数人で販売するときは共有店舗を作成し、スタッフを招待。別々のスマホから同じ店舗の商品と売上を扱えます。</p>
            <ul className="lp-feature-points"><li><Check size={18} aria-hidden="true"/>管理者・スタッフの権限設定</li><li><Check size={18} aria-hidden="true"/>同期済み端末なら通信断中も一時的に会計可能</li></ul>

          </div>
          <div className="lp-feature-visual lp-team-photo">
            <Image className="lp-team-scene" src="/lp/team.webp" width={1000} height={750} alt="イベントの屋台で協力して販売する成人スタッフ" unoptimized loading="lazy"/>
            <div className="lp-team-diagram">
              <div className="lp-team-roles">
                {[
                  {role:"スタッフA", task:"レジ", image:"team-register-v1", alt:"同じサンプル店舗の実際のレジ画面"},
                  {role:"スタッフB", task:"商品登録", image:"team-products-v1", alt:"同じサンプル店舗の実際の商品一覧・登録画面"},
                  {role:"管理者", task:"売上確認", image:"team-sales-v1", alt:"同じサンプル店舗の実際の売上画面"},
                ].map(({role,task,image,alt})=>(
                  <figure className="lp-team-device" key={role}>
                    <figcaption><span>{role}</span><strong>{task}</strong></figcaption>
                    <div className="lp-phone-bezel"><Image src={`/lp/${image}.webp`} width={780} height={1688} alt={alt} unoptimized loading="lazy"/></div>
                  </figure>
                ))}
              </div>
              <svg className="lp-team-connector" viewBox="0 0 300 38" preserveAspectRatio="none" aria-hidden="true">
                <path d="M48 0V10Q48 18 56 18H150M150 0V38M252 0V10Q252 18 244 18H150" fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinecap="round"/>
              </svg>
              <div className="lp-team-store"><House size={23} aria-hidden="true"/><strong>同じ店舗を共有</strong></div>
              <p>それぞれのスマホで、ひとつのお店を。</p>
            </div>
          </div>
        </article>
      </section>
      <section className="lp-section lp-ai-help" aria-labelledby="lp-ai-help-title">
        <div className="lp-ai-panel">
          <div className="lp-ai-copy">
            <p className="lp-kicker">AI HELP</p>
            <p className="lp-ai-eyebrow">操作も、店舗の分析も</p>
            <h2 id="lp-ai-help-title">お店のことも、<br/>AIに聞くだけ。</h2>
            <p>使い方に迷ったときも、売上や在庫を知りたいときも。同じチャットで気軽に質問できます。</p>
            <div className="lp-ai-examples"><span>昨日の昼の返品は？</span><span>今月一番売れた商品は？</span><span>在庫が少ない商品は？</span></div>
            <ul className="lp-feature-points">
              <li><Check size={18} aria-hidden="true"/>操作マニュアルに沿った案内</li>
              <li><Check size={18} aria-hidden="true"/>共有店舗の売上・返品・商品・在庫を分析</li>
              <li><Check size={18} aria-hidden="true"/>クラウドAIはログイン後、無料で1日10問</li>
              <li><Check size={18} aria-hidden="true"/>オフラインAIは操作案内をオフラインで質問可能（初回ダウンロードが必要）</li>
            </ul>

          </div>
          <div className="lp-ai-visual">
            <Phone name="ai-help" alt="実際のAIチャット画面で値札の作り方を質問した回答イメージ" />
            <span className="lp-ai-note">いつでも気軽に<br/>質問できる。</span>
          </div>
        </div>
      </section>
      <section className="lp-section lp-free" id="free">
        <div className="lp-free-panel">
          <div className="lp-free-price"><p className="lp-kicker">FREE TO START</p><span>¥0</span><strong>「ぽす」の基本機能は無料</strong></div>
          <div className="lp-free-content"><h2>まずは、無料で。</h2><p>ひとりで使うならアカウント登録不要。専用レジ端末の購入も必要ありません。共有店舗は管理者ログインとスタッフ招待で始められます。</p><Start/></div>
        </div>
      </section>
      <section className="lp-section lp-start-cost" id="cost" aria-labelledby="lp-start-cost-title">
        <div className="lp-start-cost-inner">
          <div className="lp-start-cost-heading">
            <p className="lp-kicker">START SMALL, GROW BIG</p>
            <h2 id="lp-start-cost-title">まずは、売ることに<br/>お金を使おう。</h2>
            <p>まだ事業を始めたばかりなら、大きなレジ投資は必要ないかもしれません。「ぽす」で、小さくスタート。</p>
          </div>
          <div className="lp-start-cost-card">
            <h3>導入から1年間の予算シミュレーション（1店舗）</h3>
            <dl className="lp-start-cost-rows">
              <div className="lp-start-cost-row">
                <dt>ぽす（手持ちのスマホ・基本機能）</dt><dd className="lp-start-cost-amount lp-start-cost-zero">0円</dd>
                <dd className="lp-start-cost-breakdown">導入費0円 ＋ 月額0円 × 12か月</dd>
              </div>
              <div className="lp-start-cost-row">
                <dt>専用レジ導入（仮定）</dt><dd className="lp-start-cost-amount">480,000円</dd>
                <dd className="lp-start-cost-breakdown">機器・設定費30万円 ＋ 月額1.5万円 × 12か月</dd>
              </div>
            </dl>

            <div className="lp-start-cost-saving">
              <p>この予算例なら、初年度に</p><strong>約50万円</strong><p>を、商品やお店づくりに。</p>
            </div>
          </div>
          <p className="lp-start-cost-note lp-start-cost-note-before-table">※仮定の予算による試算であり、比較表の4社の料金や節約額ではありません。端末・通信・印刷・決済サービスの費用は含みません。</p>
          <FreeFeatureComparison/>
          <section className="lp-fee-card" aria-labelledby="lp-fee-title">
            <div className="lp-fee-lead">
              <p className="lp-kicker">PAYMENT FEES</p>
              <h3 id="lp-fee-title">決済手数料も、<br/>もっとおトクに。</h3>
              <p>ご契約のQR決済をそのまま利用。<br/>ぽす独自の追加決済手数料は <strong>0円。</strong></p>
            </div>
            <div className="lp-fee-comparison">
              <p className="lp-fee-example">月100万円のQR決済・1店舗の税込月額費用例</p>
              <dl className="lp-fee-rows">
                <div className="lp-fee-row">
                  <dt>POS連携決済例<small>3.25%（税込）</small></dt>
                  <dd>32,500円</dd>
                </div>
                <div className="lp-fee-row lp-fee-direct">
                  <dt>直接契約例<small>1.6% ＋ 月1,980円（税別）</small></dt>
                  <dd>19,778円</dd>
                </div>
              </dl>
              <div className="lp-fee-saving">
                <span>年間の差</span><strong>152,664<small>円</small></strong><span>月12,722円の差</span>
              </div>
              <p className="lp-fee-note">2026年12月時点の料金例。対象プランを1店舗で契約し、同じ決済額が12か月続く場合。消費税10%で試算。初期費用等は別途。対応するQR決済ブランドや機能は契約により異なります。加盟店契約・入金確認が必要です。</p>
            </div>
          </section>
          <h3 className="lp-start-cost-growth-title">成長に合わせて、次のステップへ。</h3>
          <ol className="lp-start-cost-growth">
            <li><span aria-hidden="true">01</span><div><h4>スマホで小さくスタート</h4><p>まずは無料の「ぽす」で販売・在庫・売上管理。</p></div></li>
            <li><span aria-hidden="true">02</span><div><h4>売上が伸びたら、本格的な店舗運営へ</h4><p>必要になった時に、自分のお店に合うレジを選べます。</p></div></li>
            <li><span aria-hidden="true">03</span><div><h4>データを手元に。乗り換えにも安心。</h4><p>商品・売上データをCSV出力し、移行にも活用できます。</p></div></li>
          </ol>
          <article className="lp-accounting-flow" aria-labelledby="lp-accounting-title">
            <div className="lp-accounting-art" aria-hidden="true">
              <div className="lp-accounting-node"><span className="lp-accounting-icon"><Smartphone size={35} strokeWidth={1.6}/><span className="lp-accounting-mini"><Check size={12}/></span></span><b>ぽす</b></div>
              <ArrowRight className="lp-accounting-arrow" size={22}/>
              <div className="lp-accounting-node"><span className="lp-accounting-icon lp-accounting-file"><FileSpreadsheet size={35} strokeWidth={1.6}/></span><b>仕訳CSV</b></div>
              <ArrowRight className="lp-accounting-arrow" size={22}/>
              <div className="lp-accounting-node"><span className="lp-accounting-icon"><BookOpen size={35} strokeWidth={1.6}/></span><b>会計ソフト</b></div>
            </div>
            <div className="lp-accounting-copy">
              <h4 id="lp-accounting-title">売上データを会計ソフトへ。</h4>
              <p>仕訳CSVを出力して、確定申告の準備もスムーズに。</p>
              <div className="lp-accounting-services" aria-label="対応する仕訳CSV形式"><span>マネーフォワード クラウド</span><span>freee会計</span><span>弥生会計</span></div>
              <small>CSV取込用の出力に対応。自動連携ではありません。取込先の設定をご確認ください。</small>
            </div>
          </article>

        </div>
      </section>
      <section className="lp-section lp-assurance">
        <article><WifiOff size={26} aria-hidden="true"/><h3>通信が途切れても。</h3><p>端末内店舗は事前に読み込んであればオフライン利用が可能。共有店舗も必要なデータを取得済みでログインの有効期間内なら一時的に会計を続け、通信が戻るとクラウドに保存します。初回のデータ取得などはネット接続が必要です。</p></article>
        <article><ClipboardList size={26} aria-hidden="true"/><h3>売上も、きちんと記録。</h3><p>売上や在庫、レジ締め、帳票をまとめて管理。</p></article>
      </section>
      <section className="lp-section lp-security" aria-labelledby="lp-security-title">
        <div className="lp-section-heading">
          <p className="lp-kicker">SAFE AND SIMPLE</p>
          <h2 id="lp-security-title">あなたのお店を、<br className="lp-mobile-break"/>安心して始めよう。</h2>
          <p>必要なものだけ。大切なデータは、<br className="lp-mobile-break"/>あなたの手元から。</p>
        </div>
        <div className="lp-security-grid">
          <article><UserRoundCheck size={28} aria-hidden="true"/><h3>会員登録不要</h3><p>ひとりなら個人情報の入力なしですぐに使えます。</p></article>
          <article><Smartphone size={28} aria-hidden="true"/><h3>端末内で管理</h3><p>商品・売上を自分のスマホに保存可能。</p></article>
          <article><Cloud size={28} aria-hidden="true"/><h3>大切な店舗データをクラウドに</h3><p>共有店舗なら、保存済みの商品・売上を機種変更後も引き継ぎ、スマホやPCで使えます。1人のお店にも便利です。</p></article>
          <article><KeyRound size={28} aria-hidden="true"/><h3>Googleログイン</h3><p>専用のパスワードを作らずログイン。</p></article>
          <article><Users size={28} aria-hidden="true"/><h3>スタッフ権限</h3><p>共有店舗の操作範囲を設定。</p></article>
          <article className="lp-security-encryption"><LockKeyhole size={28} aria-hidden="true"/><div><h3>暗号化された通信</h3><p>サービスとの通信内容を暗号化して保護します。</p></div></article>
        </div>
        <article className="lp-security-payment"><ShieldCheck size={32} aria-hidden="true"/><div><h3>決済はいつものサービスで。</h3><p>スマホレジ「ぽす」は決済資金やクレジットカード情報を預からず、会計と売上の管理をお手伝いします。</p></div></article>

      </section>
      <section className="lp-section lp-how" id="usage">
        <div className="lp-section-heading"><p className="lp-kicker">GET STARTED</p><h2>始め方は、3ステップ。</h2><p>スマホひとつで、今日から。<br/>3ステップで販売をスタート。</p></div>
        <ol className="lp-steps">
          <li>
            <Image src="/lp/register-v3.webp" width={390} height={844} alt="QR・バーコードの読み取りを開始できるレジ画面" unoptimized loading="lazy"/>
            <div><span>STEP 01</span><h3>「ぽす」を開く</h3><p>ブラウザで無料スタート。ホーム画面に追加すれば、アプリのように使えます。</p></div>
          </li>
          <li>
            <Image src="/lp/new-product-v4.webp" width={390} height={844} alt="商品名や価格を入力する新規商品登録画面" unoptimized loading="lazy"/>
            <div><span>STEP 02</span><h3>商品を登録する</h3><p>商品名と価格があれば登録できます。在庫・写真は任意。市販バーコードを登録すれば値札印刷なしで会計できます。</p></div>
          </li>
          <li>
            <Image src="/lp/camera-v3.webp" width={390} height={844} alt="商品タグのQRコードをカメラで読み取る画面" unoptimized loading="lazy"/>
            <div><span>STEP 03</span><h3>スキャンして会計</h3><p>QR・バーコードを読み取り、商品をカートに追加。金額を確認してお会計。</p></div>
          </li>
        </ol>
        <div className="lp-platforms" aria-label="利用できる環境">
          <div><Globe size={23} aria-hidden="true"/><b>ブラウザ版</b><small>今すぐ使える</small></div>
          <div><House size={23} aria-hidden="true"/><b>ホーム画面から使えるアプリ</b><small>アプリ感覚で使える</small></div>
          <div><Smartphone size={23} aria-hidden="true"/><b>スマートフォンアプリ</b><small>提供予定</small></div>
        </div>
        <div className="lp-how-actions"><Start/></div>
      </section>
      <section className="lp-section lp-faq" id="questions">
        <div className="lp-section-heading"><p className="lp-kicker">FAQ</p><h2>よくある質問</h2></div>
        <div className="lp-questions">{faq.map(({question,answer})=><details key={question}><summary><span>{question}</span><ChevronDown size={20} aria-hidden="true"/></summary><p>{answer}</p></details>)}</div>
      </section>
      <section className="lp-final">
        <Image className="lp-final-photo" src="/lp/cta-scene-v2.webp" width={1536} height={1024} alt="店員がお客さまに紙袋を手渡す様子" unoptimized loading="lazy"/>
        <Image className="lp-final-logo" src="/lp/brand.webp" width={114} height={78} alt="neglegere ぽす" unoptimized loading="lazy"/>
        <p className="lp-kicker">YOUR LITTLE SHOP</p><h2>さあ、あなたのお店を<br/>はじめましょう。</h2><p>スマホひとつで、新しい「売る」を。</p><Start light/>
        <small>ひとりなら登録不要・専用レジ端末不要</small><p>今すぐ、あなたのスマホで。</p>
      </section>
    </main>
    <footer className="lp-footer">
      <a href="/lp/" aria-label="紹介ページの先頭"><Image src="/lp/brand.webp" unoptimized loading="lazy" width={94} height={64} alt="neglegere ぽす"/></a>
      <p>© neglegere</p><nav aria-label="ご利用にあたって"><LegalLinks /><a href="/manual">操作マニュアル</a><a href="https://neglegere.com">運営サイト</a></nav>
    </footer>
  </div>;
}
