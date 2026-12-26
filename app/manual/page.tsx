import type { Metadata } from "next";
import { Manual } from "./manual";
import "./manual.css";
export const metadata: Metadata = { title: "操作マニュアル | neglegere ぽす", alternates: { canonical: "/manual" }, description: "商品登録から値札印刷、お会計、返品、店舗共有まで。実際の画面で確認できるスマホレジ「ぽす」の使い方。" };
export default function ManualPage() { return <Manual />; }
