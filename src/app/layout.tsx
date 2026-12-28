import type { Metadata } from "next";
import { Suspense } from "react";
import { SessionProvider } from "@/components/original-home/SessionProvider";
import OriginalHomeRow from "@/components/original-home/OriginalHomeRow";
import { WorkPagesProvider } from "@/components/original-home/WorkPages";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/600.css";
import "@fontsource/noto-sans-sc/700.css";
import "./(original-home)/original-home-theme.css";
import "./(original-home)/v2-globals.css";
import "./(original-home)/workspace.css";
import "./(original-home)/entry-surfaces.css";
import "./(original-home)/work-pages.css";
import "./(logo-motion)/entry.css";
import "./arc-transition.css";
import "./workspace-session.css";

export const metadata: Metadata = {
  title: "溯格 SUGRID · 库存工作台",
  description: "松诚科技 · 溯格库存工作台",
  icons: { icon: "/brand/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <Suspense fallback={<div className="session-wait" role="status">正在打开工作台…</div>}>
          <SessionProvider><WorkPagesProvider><OriginalHomeRow>{children}</OriginalHomeRow></WorkPagesProvider></SessionProvider>
        </Suspense>
      </body>
    </html>
  );
}
