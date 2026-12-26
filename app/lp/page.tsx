import type { Metadata, Viewport } from "next";
import Image from "next/image";
import {
  ArrowDown, ArrowRight, Barcode, Check, ChevronDown, Wallet,
  ClipboardList, PackageCheck, Printer, ScanLine, Smartphone, Users, WifiOff,
} from "lucide-react";
import { Logo } from "../../components/logo";
import "./landing.css";

const title = "neglegere ぽす | 無料のスマホレジ";
const description = "フリマ、学園祭、小さなお店に。スマホだけでQR・バーコード会計、商品・在庫管理、値札印刷、売上集計。ひとりなら登録不要。複数人でも使える無料のスマホレジです。";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/lp" },
  openGraph: {
    title, description, url: "/lp", siteName: "neglegere POS", locale: "ja_JP", type: "website",
    images: [{url:"/pos-social.jpg",width:1200,height:630,alt:"neglegere ぽす"}],
  },
  twitter: { card:"summary_large_image", title, description, images:["/pos-social.jpg"] },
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
  {index:"01",icon:ScanLine,title:"読み取って、すぐ会計。",description:"スマホのカメラでQRコードやバーコードを読み取るだけ。商品をカートに入れて、金額を確認すれば会計できます。登録済み商品を探す手間を減らせます。",points:["スマホのカメラでスキャン","商品登録・値引き・在庫管理"],screen:"register",alt:"QR・バーコードをスキャンするレジ画面"},
  {index:"02",icon:Printer,title:"値札まで、つくれる。",description:"商品ごとのQRコードや価格を入れた値札を、自分で作成できます。シール・縦長タグ・商品一覧など、用途に合わせて印刷用データを保存。家庭やコンビニのプリンターでも使えます。",points:["A4・A3のPDF、L・2L判JPEG","ラベルやタグ、商品一覧を作成"],screen:"print",alt:"商品名・価格・QRコードの印刷プレビュー"},
  {index:"03",icon:Smartphone,title:"誰でも迷わず使える。",description:"商品、バーコード、レジ、売上、設定。必要な操作をすぐに見つけられるシンプルな画面です。商品名と価格を登録して、お店を始めましょう。",points:["写真・絵文字付きの商品管理","売上集計とCSV・PDF保存"],screen:"products",alt:"写真や絵文字付きの商品管理画面"},
] as const;

const faq = [
  {question:"本当に無料ですか？",answer:"はい。ぽすの基本機能は無料で利用できます。スマホからブラウザでアクセスするだけです。印刷する際の用紙・プリンターや通信料、外部の決済サービス利用料は別途必要になる場合があります。"},
  {question:"アカウント登録は必要ですか？",answer:"ひとりで端末内の店舗を使う場合は、アカウント登録不要です。複数の端末で店舗を共有する場合は、管理者がログインして共有店舗を作成し、スタッフを招待します。"},
  {question:"インターネットがなくても使えますか？",answer:"端末内の店舗は、利用前に一度オンラインで読み込んでおけばオフラインでも会計できます。共有店舗は同期済み・認証期限内の端末で一時的に会計を続け、復旧後に同期します。共有店舗の初回同期や一部の操作はオンラインが必要です。"},
  {question:"専用機器やアプリは必要ですか？",answer:"スマホのカメラとブラウザで利用できるので、専用のレジ端末は不要です。ホーム画面に追加するとアプリのように開けます。値札を紙に印刷するにはプリンター等が必要です。"},
  {question:"PayPayやクレジットカードの決済もできますか？",answer:"ぽすは会計金額や支払い方法、売上を記録するレジです。決済そのものは行いません。外部決済サービスを利用する場合は、そのサービスで入金を確認してください。"},
  {question:"端末を変更するときはどうすればよいですか？",answer:"端末内店舗のデータはブラウザ内に保存されます。端末変更・データ消去の前に、設定からバックアップを保存してください。共有店舗ではログイン・同期状態と未同期会計の有無を確認してから移行してください。"},
];

function Phone({name,alt,priority=false,caption="実際の操作画面（サンプル店舗）"}:{name:string;alt:string;priority?:boolean;caption?:string}) {
  return <figure className="lp-phone">
    <div className="lp-phone-bezel">
      <Image src={"/lp/"+name+".webp"} alt={alt} width={780} height={1688} unoptimized priority={priority} />
    </div>
    <figcaption>{caption}</figcaption>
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
        <Start />
      </div>
    </header>
    <main id="lp-main" className="lp-main">
      <section className="lp-hero">
        <div className="lp-hero-content">
          <p className="lp-eyebrow"><span className="lp-dot"/> 小さなお店のための、無料スマホレジ</p>
          <h1><span className="lp-title-line">スマホひとつで、</span><span className="lp-title-line">今日から<span className="lp-title-accent">お店。</span></span></h1>
          <p className="lp-hero-lead">商品を登録して、QR・バーコードで会計。<br className="lp-desktop-break"/>値札も、売上管理も、これひとつ。</p>
          <p className="lp-hero-sub">フリマ、学園祭、キッチンカー、小さなお店に。<br/>あなたの「売る」を、もっと身近に。</p>
          <Start />
          <ul className="lp-checks"><li><Check size={17} aria-hidden="true"/>ひとりなら登録不要</li><li><Check size={17} aria-hidden="true"/>専用レジ端末不要</li><li><Check size={17} aria-hidden="true"/>無料</li></ul>
          <a className="lp-scroll" href="#features"><ArrowDown size={15} aria-hidden="true"/> ぽすでできること</a>
        </div>
        <div className="lp-hero-visual">
          <Image className="lp-hero-photo" src="/lp/market.webp" width={1440} height={960} alt="小さなフリーマーケットでスマホを使って会計する様子" unoptimized priority />
          <div className="lp-hero-phone"><Phone name="register" alt="実際のスマホレジ画面（サンプル店舗）" priority caption="実際の画面"/></div>
          <span className="lp-photo-note">小さな販売の、頼れる相棒。</span>
        </div>
      </section>
      <div className="lp-proof">
        <div><Wallet aria-hidden="true"/><span><strong>無料で使える</strong><small>はじめての販売にも</small></span></div>
        <div><Barcode aria-hidden="true"/><span><strong>QR・JAN対応</strong><small>カメラで読み取り</small></span></div>
        <div><Printer aria-hidden="true"/><span><strong>値札を印刷</strong><small>家庭・コンビニでも</small></span></div>
        <div><Users aria-hidden="true"/><span><strong>店舗を共有</strong><small>複数人でお店番</small></span></div>
      </div>
      <section className="lp-section lp-features" id="features">
        <div className="lp-section-heading"><p className="lp-kicker">FEATURES</p><h2>売ることに、<br className="lp-mobile-break"/>もっと集中できる。</h2><p>お店の準備から会計、売上の記録まで。<br/>難しい設定は必要ありません。</p></div>
        {features.map((feature,i)=><article key={feature.index} className={"lp-feature"+(i%2?" lp-feature-reverse":"")}>
          <div className="lp-feature-content">
            <div className="lp-feature-index"><span>{feature.index}</span><feature.icon size={25} aria-hidden="true"/></div>
            <h3>{feature.title}</h3><p>{feature.description}</p>
            <ul className="lp-feature-points">{feature.points.map(point=><li key={point}><Check size={18} aria-hidden="true"/>{point}</li>)}</ul>
          </div>
          <div className={"lp-feature-visual lp-feature-visual-"+feature.screen}>
            {feature.screen==="print"&&<div className="lp-label-art">
              <figure className="lp-label-horizontal"><Image src="/lp/horizontal.webp" alt="ぽすで出力した横長のQR付き値札シール" width={720} height={360} unoptimized loading="lazy"/><figcaption>横長シール</figcaption></figure>
              <figure className="lp-label-vertical"><Image src="/lp/vertical.webp" alt="ぽすで出力した縦長のQR付き値札タグ" width={360} height={720} unoptimized loading="lazy"/><figcaption>縦長タグ</figcaption></figure>
              <p>実際の印刷データ（サンプル）</p>
            </div>}
            {feature.screen==="register"?<><div className="lp-register-pair"><Phone name="camera" alt="実際のカメラで商品QRを読み取る画面（サンプル）" caption="① カメラで読み取り"/><Phone name="scan-result" alt="QR認識後に商品名・価格・カート追加を表示する実際の画面（サンプル）" caption="② 商品と価格を確認"/></div><figure className="lp-payment-snippet"><div><Image src="/lp/payment.webp" alt="お会計金額とお客さま向け表示の実際の画面" width={780} height={1688} unoptimized loading="lazy"/></div><figcaption>③ お支払い画面（抜粋）</figcaption></figure></>:<Phone name={feature.screen} alt={feature.alt}/>}
            {feature.screen!=="print"&&<div className="lp-screen-notes" aria-label="画面のポイント">{(feature.screen==="register"?["カメラでQR・バーコード読取","合計金額・値引きを確認"]:["商品をすぐ登録","在庫と価格を一覧で確認"]).map(note=><span key={note}><Check size={15} aria-hidden="true"/>{note}</span>)}</div>}
          </div>
        </article>)}
        <article className="lp-feature lp-feature-reverse lp-feature-team">
          <div className="lp-feature-content"><div className="lp-feature-index"><span>04</span><Users size={25} aria-hidden="true"/></div>
            <h3>ひとりでも、みんなでも。</h3><p>ひとりで使うなら登録不要。複数人で販売するときは共有店舗を作成し、スタッフを招待。別々のスマホから同じ店舗の商品と売上を扱えます。</p>
            <ul className="lp-feature-points"><li><Check size={18} aria-hidden="true"/>管理者・スタッフの権限設定</li><li><Check size={18} aria-hidden="true"/>同期済み端末なら通信断中も一時的に会計可能</li></ul>
            <small>共有店舗の利用には管理者ログインと初回同期が必要です。</small>
          </div>
          <div className="lp-feature-visual lp-team-photo"><Image className="lp-team-scene" src="/lp/team.webp" width={1000} height={750} alt="イベントの屋台で協力して販売する成人スタッフ" unoptimized loading="lazy"/><figure className="lp-sharing-snippet"><div><Image src="/lp/sharing.webp" width={780} height={1688} alt="スタッフ・レジのみの権限編集と招待発行を表示する実際の画面" unoptimized loading="lazy"/></div><figcaption>共有店舗のスタッフ・招待画面（サンプル・抜粋）</figcaption></figure></div>
        </article>
      </section>
      <section className="lp-section lp-uses">
        <div className="lp-section-heading"><p className="lp-kicker">FOR YOUR SHOP</p><h2>こんな販売に、ぴったり。</h2></div>
        <div className="lp-use-grid">
          <article><span>01</span><h3>フリーマーケット</h3><p>手作り雑貨や不用品など、一日だけの店舗も手軽に。</p></article>
          <article><span>02</span><h3>学園祭・地域イベント</h3><p>複数人で商品と売上を共有しながら、スムーズにお店番。</p></article>
          <article><span>03</span><h3>小さなお店・移動販売</h3><p>日々の在庫、会計、売上をひとつのスマホで管理。</p></article>
        </div>
      </section>
      <section className="lp-section lp-free" id="free">
        <div className="lp-free-panel">
          <div className="lp-free-price"><p className="lp-kicker">FREE TO START</p><span>¥0</span><strong>ぽすの基本機能は無料</strong></div>
          <div className="lp-free-content"><h2>まずは、無料で。</h2><p>ひとりで使うならアカウント登録不要。専用レジ端末の購入も必要ありません。共有店舗は管理者ログインとスタッフ招待で始められます。</p><Start/><small>通信料、用紙・印刷費や外部決済サービスの利用料などは別途かかる場合があります。ぽすは決済処理を行いません。</small></div>
        </div>
      </section>
      <section className="lp-section lp-how" id="usage">
        <div className="lp-section-heading"><p className="lp-kicker">GET STARTED</p><h2>始め方は、3ステップ。</h2><p>まずはお手持ちのスマホでお試しください。</p></div>
        <ol className="lp-steps">
          <li><span>01</span><Smartphone size={35} aria-hidden="true"/><h3>ぽすを開く</h3><p>ブラウザから無料でスタート。ホーム画面に追加すれば、アプリのように開けます。</p></li>
          <li><span>02</span><PackageCheck size={35} aria-hidden="true"/><h3>商品を登録する</h3><p>商品名、価格、在庫を入力。必要に応じて写真や値札も用意できます。</p></li>
          <li><span>03</span><ScanLine size={35} aria-hidden="true"/><h3>会計する</h3><p>商品を読み取ってカートに入れ、支払いを確認したら会計を記録します。</p></li>
        </ol>
        <div className="lp-how-actions"><Start/><p>専用レジ端末の購入は不要です。</p></div>
      </section>
      <section className="lp-section lp-assurance">
        <article><WifiOff size={26} aria-hidden="true"/><h3>通信が途切れても。</h3><p>端末内店舗は事前に読み込んであればオフライン利用が可能。共有店舗も同期済み端末で一時的に会計を続けられます。</p></article>
        <article><ClipboardList size={26} aria-hidden="true"/><h3>売上も、きちんと記録。</h3><p>売上や在庫、レジ締め、帳票を管理。端末内店舗のデータはバックアップも忘れずに。</p></article>
      </section>
      <section className="lp-section lp-faq" id="questions">
        <div className="lp-section-heading"><p className="lp-kicker">FAQ</p><h2>よくある質問</h2></div>
        <div className="lp-questions">{faq.map(({question,answer})=><details key={question}><summary><span>{question}</span><ChevronDown size={20} aria-hidden="true"/></summary><p>{answer}</p></details>)}</div>
      </section>
      <section className="lp-final">
        <Logo width={124} height={84} alt="neglegere ぽす"/>
        <p className="lp-kicker">YOUR LITTLE SHOP</p><h2>さあ、あなたのお店を<br/>はじめましょう。</h2><p>スマホひとつで、新しい「売る」を。</p><Start light/>
      </section>
    </main>
    <footer className="lp-footer">
      <a href="/lp/" aria-label="紹介ページの先頭"><Logo width={94} height={64} alt="neglegere ぽす"/></a>
      <p>© neglegere</p><a href="https://neglegere.com">運営サイト</a>
    </footer>
  </div>;
}
