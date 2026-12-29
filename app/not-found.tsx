import Link from "next/link";
import { Button } from "../components/button";

export default function NotFound() {
  return <main>
    <section className="stack">
      <h1>ページが見つかりません</h1>
      <p>アドレスを確認するか、ぽすのトップ画面から操作してください。</p>
      <Button asChild><Link href="/">ぽすへ戻る</Link></Button>
    </section>
  </main>;
}
