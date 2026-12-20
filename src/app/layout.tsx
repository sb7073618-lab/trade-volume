import type { Metadata, Viewport } from "next";
import { DEFAULT_SITE_TITLE } from "@/lib/site-title";
import "./globals.css";

export const metadata: Metadata = {
  title: DEFAULT_SITE_TITLE,
  description: "TRON 链上 TRC20-USDT 当日交易量",
};

export const viewport: Viewport = {
  themeColor: "#07101c",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&family=Outfit:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
