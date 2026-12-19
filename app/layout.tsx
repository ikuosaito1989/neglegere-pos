import "./style.css";
import type { Metadata } from "next";

const title = "neglegere POS｜スマホレジ";
const description =
  "QRコードで商品登録・会計・売上管理ができる、オフライン対応のスマホレジ。";
const imageAlt = "neglegere POSのロゴ";

export const metadata: Metadata = {
  metadataBase: new URL("https://neglegere-pos.ikuosaito1989.workers.dev"),
  title,
  description,
  applicationName: "neglegere POS",
  alternates: { canonical: "/" },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: { url: "/192.png", sizes: "192x192", type: "image/png" },
    apple: { url: "/180.png", sizes: "180x180", type: "image/png" },
  },
  appleWebApp: { capable: true, title: "neglegere POS" },
  openGraph: {
    title,
    description,
    url: "/",
    siteName: "neglegere POS",
    locale: "ja_JP",
    type: "website",
    images: [
      { url: "/pos-social.jpg", width: 1200, height: 630, alt: imageAlt },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [{ url: "/pos-social.jpg", alt: imageAlt }],
  },
};
export const viewport = { viewportFit: "cover", themeColor: "#0f172a" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
