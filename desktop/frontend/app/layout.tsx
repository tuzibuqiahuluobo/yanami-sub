import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SakugaMotion } from "@/components/SakugaControls";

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
        {/* These vendor scripts register custom elements and share one canvas. */}
        <script src="./tooltip.js" defer />
        <script src="./input.js" defer />
        <script src="./slider.js" defer />
        <script src="./checkbox.js" defer />
      </head>
      <body><SakugaMotion>{children}</SakugaMotion></body>
    </html>
  );
}
