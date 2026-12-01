import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "衣序 · Style Atlas | 探索你的个人风格",
  description: "从喜欢的穿搭开始，建立可理解、可调整的审美坐标，整理衣橱并探索新的视觉可能。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
