import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "外食あんしんマップ",
  description:
    "外食の不確実性を下げるための下見・作戦共有マップ。トイレ・混雑・音量・注文方法などの情報を共有します。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body className="antialiased">{children}</body>
    </html>
  );
}
