"use client";
import {useState} from "react";
import {disableAnalytics} from "../../lib/analytics";
export default function AnalyticsOptOut(){
  const [result,setResult]=useState("");
  return <main className="main" style={{maxWidth:510,margin:"24px auto",padding:16}}>
    <section className="card" style={{padding:16,display:"grid",gap:16}}>
      <h1>アクセス解析の停止</h1>
      <p>このブラウザでGoogle Analyticsによるアクセス解析を停止できます。ぽすの機能や店舗データには影響しません。</p>
      <button type="button" className="outlineBtn" onClick={()=>setResult(disableAnalytics()?"アクセス解析を停止しました。":"ブラウザの設定により停止設定を保存できませんでした。")}>アクセス解析を停止する</button>
      {result&&<p role="status">{result}</p>}
      <a href="https://neglegere.com/privacy#pos">プライバシーポリシーに戻る</a>
    </section>
  </main>;
}
