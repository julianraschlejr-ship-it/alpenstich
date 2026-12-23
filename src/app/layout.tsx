import type { Metadata, Viewport } from "next";
import "./globals.css";
import { NativeBoot } from "@/components/NativeBoot";
import { Toaster } from "@/components/Toaster";

export const metadata: Metadata = {
  title: "Alpenstich · Race Control",
  description: "Einsatzsteuerung für Projekt Alpenstich (private Radfahrt)",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Alpenstich", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b0f14", viewportFit: "cover" };

const themeScript = `(function(){try{var t=localStorage.getItem('alpenstich.theme');if(!t){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}})();
if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de-CH" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body>
        <NativeBoot />
        <Toaster />
        {children}
      </body>
    </html>
  );
}
