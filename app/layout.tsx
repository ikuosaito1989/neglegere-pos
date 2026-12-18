import "./style.css";
export const metadata = {
  title: "Neglegere POS｜スマホレジ",
  manifest: "/manifest.webmanifest",
  icons: { apple: "/192.png", icon: "/192.png" },
};
export const viewport = { viewportFit: "cover", themeColor: "#086656" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
