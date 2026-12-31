import type { Metadata } from "next";
import type { ReactNode } from "react";
import { UiMotion } from "@/components/Controls";

import "./globals.css";

export const metadata: Metadata = {
  title: "Yanami Sub",
  description: "专注、可靠的本地字幕工作台",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="icon" href="./icon.png" type="image/png" />
        <link rel="stylesheet" href="./fonts/harmony.css" />
      </head>
      <body><UiMotion>{children}</UiMotion></body>
    </html>
  );
}
