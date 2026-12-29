"use client";

import { ErrorRecovery } from "../components/error-recovery";
import "./style.css";

// A failed root layout may not have run its theme initializer. Read only the
// display preference and choose the same shared light/dark palette.
const fallbackTheme = `(()=>{try{const m=localStorage.getItem("pos.theme");document.documentElement.dataset.theme=m==="dark"||m==="light"?m:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}catch{}})()`;

export default function GlobalError({error,reset}:{error:Error;reset:()=>void}) {
  return <html lang="ja" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{__html:fallbackTheme}}/></head>
    <body><ErrorRecovery error={error} reset={reset}/></body>
  </html>;
}
