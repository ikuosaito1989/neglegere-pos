"use client";

import { useEffect, useRef, useState } from "react";
import {trackAnalytics} from "../../lib/analytics";
import { Play } from "lucide-react";

const base = "/lp/video/cm-";

export function PromoVideo() {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const autoAttempted = useRef(false);
  const requestedPlay = useRef(false);
  const inView = useRef(false);
  const [ratio, setRatio] = useState<"9x16" | "16x9" | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateRatio = () => {
      video.current?.pause();
      setRatio(media.matches ? "9x16" : "16x9");
    };
    updateRatio();
    media.addEventListener("change", updateRatio);
    const pauseHidden = () => {
      if (document.hidden) {
        requestedPlay.current = false;
        video.current?.pause();
      }
    };
    document.addEventListener("visibilitychange", pauseHidden);
    const reduceMotion = () => {
      if (motion.matches) {
        requestedPlay.current = false;
        video.current?.pause();
      }
    };
    motion.addEventListener("change", reduceMotion);
    const observer = new IntersectionObserver(([entry]) => {
      inView.current = entry.isIntersecting && entry.intersectionRatio >= 0.35;
      if (!inView.current) {
        requestedPlay.current = false;
        video.current?.pause();
      } else if (!motion.matches && !document.hidden && !autoAttempted.current) {
        autoAttempted.current = true;
        requestedPlay.current = true;
        setLoaded(true);
      }
    }, { threshold: [0, 0.35] });
    if (frame.current) observer.observe(frame.current);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", updateRatio);
      motion.removeEventListener("change", reduceMotion);
      document.removeEventListener("visibilitychange", pauseHidden);
    };
  }, []);

  // The first visible playback is muted; native controls allow sound and replay.
  useEffect(() => {
    const el = video.current;
    if (!loaded || !ratio || !el || !requestedPlay.current) return;
    requestedPlay.current = false;
    if (!inView.current || document.hidden) return;
    el.muted = true;
    void el.play().catch(() => {
      // Autoplay can be blocked by device/browser settings. Native play works.
    });
  }, [loaded, ratio]);

  function start() {
    if (!ratio) return;
    autoAttempted.current = true;
    setFailed(false);
    if (video.current && !failed) {
      void video.current.play().catch(() => {});
    } else {
      requestedPlay.current = true;
      setLoaded(true);
    }
  }

  return (
    <section className="lp-section lp-promo" aria-labelledby="lp-promo-title">
      <div className="lp-section-heading">
        <p className="lp-kicker">HOW IT WORKS</p>
        <h2 id="lp-promo-title">59秒でわかる、<br className="lp-mobile-break"/>スマホレジ「ぽす」。</h2>
        <p>商品登録から値札づくり、会計、売上管理まで。<br className="lp-mobile-break"/>実際の操作をご覧ください。</p>
      </div>
      <div className="lp-promo-frame" ref={frame}>
        {loaded && ratio && !failed ? (
          <video key={ratio} ref={video} src={base + ratio + ".mp4"} poster={base + ratio + ".webp"}
            muted playsInline controls preload="metadata" aria-label="スマホレジ「ぽす」の紹介動画"
            onPlay={()=>trackAnalytics("lp_video_play")}
            onError={() => { setFailed(true); setLoaded(false); }}>
            動画を再生できない場合は、下のリンクから開けます。
          </video>
        ) : (
          <>
            <picture>
              <source media="(max-width: 767px)" srcSet={base + "9x16.webp"} />
              <img src={base + "16x9.webp"} alt="スマホレジ「ぽす」の紹介動画の表紙" width={1280} height={720} loading="lazy" />
            </picture>
            <button type="button" className="lp-promo-play" onClick={start} aria-label="紹介動画を再生" disabled={!ratio}>
              <Play size={24} fill="currentColor" aria-hidden="true"/> 再生する
            </button>
          </>
        )}
      </div>
      <div className="lp-promo-caption">
        <p>{failed ? "動画を読み込めませんでした。再生するか、下のリンクから開いてください。" : "約59秒・音声は再生コントロールからオンにできます。"}</p>
        <a data-pos-analytics="lp-video" href={base+(ratio??"16x9")+".mp4"} target="_blank" rel="noopener">動画を別画面で見る ↗</a>
      </div>
    </section>
  );
}
