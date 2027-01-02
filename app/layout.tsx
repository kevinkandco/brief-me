import "./globals.css";
import "./motion.css";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { AutoBrief } from "./autobrief";
import { LiveData } from "./live";
import { NavProgress } from "./navprogress";
import { Keys } from "./keys";
import { PersonHost } from "./person";
import { DelegateHost } from "./delegatehost";
import { Suspense } from "react";
import { AudioHost } from "./nowplaying";
import { LiveReplies } from "./livereplies";
import { ReadLaterHost } from "./readlater";
import { BackAfterHost } from "./comesback";
import { TaskHost } from "./tasks";

export const metadata: Metadata = {
  title: "Brief Me",
  description: "Go offline. Brief Me keeps watch.",
  appleWebApp: { capable: true, title: "Brief Me", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#FFFFFF" }, { media: "(prefers-color-scheme: dark)", color: "#131A1C" }] };

const AUTO_THEME = `(function(){var m=matchMedia("(prefers-color-scheme: dark)"),h=document.documentElement;function s(){h.setAttribute("data-theme",m.matches?"dark":"light")}s();m.addEventListener("change",s)})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("bm_theme")?.value;
  return (
    <html lang="en" data-theme={theme === "light" || theme === "dark" ? theme : undefined} suppressHydrationWarning>
      <head>
        {/* Auto theme: mirror the system setting onto data-theme before paint, so every html[data-theme=dark] rule applies (and keeps following the system). */}
        {theme === "light" || theme === "dark" ? null : <script dangerouslySetInnerHTML={{ __html: AUTO_THEME }} />}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;1,6..72,400&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet" />
      </head>
      <body><AudioHost><Suspense fallback={null}><NavProgress /></Suspense>{children}<AutoBrief /><LiveData /><Suspense fallback={null}><Keys /></Suspense><PersonHost /><DelegateHost /><LiveReplies /><ReadLaterHost /><BackAfterHost /><TaskHost /></AudioHost></body>
    </html>
  );
}
