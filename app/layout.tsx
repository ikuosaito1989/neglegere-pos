import { LogoutGate } from "../components/logout-gate";
import { RetiredAiCleanup } from "../components/retired-ai-cleanup";
import { ConfirmationDialog } from "../components/confirmation-dialog";
import "./style.css";
import screens from "./startup.json";
import { themeInitialization, launchBackground, darkBackground } from "../lib/theme";
import type { Metadata } from "next";

const title = "neglegere ぽす | スマホレジ";
const description =
  "QRコードで商品登録・会計・売上管理ができる、オフライン対応のスマホレジ。";
const imageAlt = "neglegere POSのロゴ";

const startupImages = screens.flatMap(([w, h, dpr]) => {
  const device = `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr})`;
  const se2 = w === 375 && h === 667 && dpr === 2;
  const orientations = se2 ? ["portrait"] : ["landscape", "portrait"];
  return orientations.map((orientation) => ({
    url: "/launch/" + w * dpr + "-" + h * dpr + "-" + orientation + ".png",
    media: se2
      ? device
      : `screen and ${device} and (orientation: ${orientation})`,
  }));
});

export const metadata: Metadata = {
  metadataBase: new URL("https://pos.neglegere.com"),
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
    title: "neglegereぽす",
    statusBarStyle: "default",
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
export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: launchBackground,
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <head>
        {/* Declare the links directly here. This placement was verified on iPhone SE. */}
        {startupImages.map(({ url, media }) => (
          <link
            key={url}
            rel="apple-touch-startup-image"
            href={url}
            media={media}
          />
        ))}
        {/* Native splash uses the neutral light fallback; align the initial
            document canvas before CSS/React are loaded. */}
        <style>{`html{background-color:${launchBackground}}html[data-theme=dark]{background-color:${darkBackground}}`}</style>
        {/* Set before first paint, including when hydration is delayed. */}
        <script
          dangerouslySetInnerHTML={{
            // WebKit can ignore viewport zoom limits. Leave single-touch events alone.
            __html: `
              ${themeInitialization}
              if (navigator.standalone === true) document.documentElement.setAttribute("data-ios-standalone", "");
              try {
                if (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) document.documentElement.setAttribute("data-pos-remote", "");
              } catch {}
              if (/Android/i.test(navigator.userAgent)) {
                window.addEventListener("beforeinstallprompt", event => {
                  event.preventDefault();
                  window.posInstallPrompt = event;
                  window.dispatchEvent(new Event("posinstallpromptchange"));
                });
                window.addEventListener("appinstalled", () => {
                  window.posInstalled = true;
                  delete window.posInstallPrompt;
                  window.dispatchEvent(new Event("posinstallpromptchange"));
                });
              }
              // The initial document may restore a saved theme and tab before
              // hydration, and the catalog arrives asynchronously. Only enable
              // control color transitions after actual user interaction.
              const enableControlColorTransitions = event => {
                if (!event.isTrusted) return;
                document.documentElement.setAttribute("data-pos-control-interacted", "");
                window.removeEventListener("pointerdown", enableControlColorTransitions, true);
                window.removeEventListener("keydown", enableControlColorTransitions, true);
              };
              window.addEventListener("pointerdown", enableControlColorTransitions, { capture: true, passive: true });
              window.addEventListener("keydown", enableControlColorTransitions, { capture: true, passive: true });
              // Touch navigation and dialog autofocus must not paint the
              // browser's keyboard focus ring. Keep real focus and the caret;
              // a hardware keyboard Tab restores visible focus immediately.
              const root = document.documentElement;
              const coarse = window.matchMedia("(hover: none) and (pointer: coarse)");
              const touchFocus = () => root.setAttribute("data-pos-touch-focus", "");
              if (coarse.matches) touchFocus();
              window.addEventListener("pointerdown", event => {
                if (event.pointerType === "touch" || coarse.matches) touchFocus();
                else root.removeAttribute("data-pos-touch-focus");
              }, { capture: true, passive: true });
              window.addEventListener("keydown", event => {
                if (event.key === "Tab") root.removeAttribute("data-pos-touch-focus");
              }, true);
              let pressed;
              let pressPointer;
              const clearPress = () => {
                pressed?.removeAttribute("data-pressed");
                pressed = undefined;
                pressPointer = undefined;
              };
              window.addEventListener("pointerdown", event => {
                if (event.pointerType !== "touch" || !event.isPrimary) return;
                clearPress();
                const control = event.target.closest('button, a, summary, input[type="button"], input[type="submit"], input[type="reset"], [role="button"]');
                if (!control || control.matches(':disabled, [aria-disabled="true"]')) return;
                pressed = control;
                pressPointer = event.pointerId;
                pressed.setAttribute("data-pressed", "");
              }, { capture: true, passive: true });
              for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
                window.addEventListener(type, event => {
                  if (event.pointerId === pressPointer) clearPress();
                }, true);
              }
              window.addEventListener("blur", clearPress);
              if ("ontouchstart" in window && location.pathname !== "/lp" && location.pathname !== "/lp/") {
                for (const type of ["gesturestart", "gesturechange"]) {
                  document.addEventListener(type, event => event.preventDefault(), { passive: false });
                }
              }
            `,
          }}
        />
      </head>
      <body><LogoutGate>{children}<ConfirmationDialog /></LogoutGate><RetiredAiCleanup /></body>
    </html>
  );
}
