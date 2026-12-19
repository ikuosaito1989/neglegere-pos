import "./style.css";
import Image from "next/image";
import screens from "./startup.json";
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
  // Next.js emits only the unprefixed mobile-web-app-capable for capable: true.
  other: { "apple-mobile-web-app-capable": "yes" },
  appleWebApp: {
    capable: true,
    title: "neglegere POS",
    statusBarStyle: "default",
    startupImage: screens.flatMap(([w, h, dpr]) =>
      ["portrait", "landscape"].map((orientation) => ({
        url: "/launch/" + w * dpr + "-" + h * dpr + "-" + orientation + ".png",
        media: `screen and (device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: ${orientation})`,
      })),
    ),
  },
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
    <html lang="ja" suppressHydrationWarning>
      <head>
        <link rel="preload" as="image" href="/pos-logo.webp" />
        {/* Set before first paint, including when hydration is delayed. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'if (navigator.standalone === true) document.documentElement.setAttribute("data-ios-standalone", "")',
          }}
        />
      </head>
      <body>
        <div id="ios-startup" aria-hidden="true">
          <Image
            src="/pos-logo.webp"
            width={120}
            height={82}
            loading="eager"
            unoptimized
            alt=""
          />
        </div>
        {children}
      </body>
    </html>
  );
}
