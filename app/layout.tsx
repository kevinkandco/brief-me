import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Brief Me", description: "Go offline. Brief Me keeps watch." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
