import Link from "next/link";
import type { Metadata } from "next";
import Image from "next/image";
import { Smartphone, Globe, Sparkles } from "lucide-react";
import { Button } from "../../components/button";
import { InstallButton } from "./install-button";

const title = "ぽす｜店舗への招待";
const description = "アプリ版・Web版のぽすから招待コードを入力して店舗に参加できます。アカウント登録は不要です。";
const images = [{ url: "/invite-social.png", width: 1200, height: 630, alt: title }];
export const metadata: Metadata = {
  title, description,
  alternates: { canonical: "/invite" },
  openGraph: { title, description, url: "/invite", images, type: "website" },
  twitter: { card: "summary_large_image", title, description, images },
};

export default function InviteGuide() {
  return (
    <main className="flex flex-col gap-4 mx-auto leading-relaxed" style={{maxWidth: 600}}>
      <div className="text-center">
        <Image unoptimized src="/pos-logo.webp" alt="ぽす" width={114} height={78} className="mx-auto" />
        <h1 className="my-3 text-2xl font-bold">店舗への招待</h1>
        <p>招待コードで店舗に参加できます。<br />アカウント登録は不要です。</p>
        <p className="mt-3 text-sm font-bold">発行から30分以内・1回限り有効</p>
      </div>
      <section>
        <h2><Smartphone />アプリ版をご利用の方</h2>
        <p>ホーム画面から「ぽす」を起動し、設定の「店舗に参加する」に招待コードを入力して「招待を確認」を押します。</p>
        <Image unoptimized src="/invite-entry.png" width={362} height={252} alt="設定画面の「店舗に参加する」にある招待コード入力欄と確認ボタン" className="mx-auto max-w-full h-auto rounded-2xl" />
      </section>
      <section>
        <h2><Globe />Web版をご利用の方</h2>
        <p>普段お使いのブラウザでぽすを開き、設定の「店舗に参加する」に招待コードを入力してください。</p>
        <p>LINEで開いている場合は、メニューからSafariやChromeなど普段のブラウザで開き直してください。</p>
        <Button asChild><Link href="/" prefetch={false}>Web版を開く</Link></Button>
      </section>
      <section>
        <h2><Sparkles />初めてご利用の方</h2>
        <p>「Web版を開く」からすぐに使えます。アプリ版で参加する場合は、コードを入力する前に、開いたWeb版をホーム画面に追加してください。</p>
        <p><b>iPhone</b>　Safariの共有メニューから「ホーム画面に追加」を選びます。</p>
        <p><b>Android</b>　Chromeのメニューから「ホーム画面に追加」を選び、インストールします。</p>
        <InstallButton />
        <p>追加したぽすを起動し、設定から店舗に参加してください。</p>
      </section>
    </main>
  );
}
