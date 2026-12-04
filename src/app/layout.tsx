import type { Metadata } from "next";
import { Geist, JetBrains_Mono } from "next/font/google";
import "../styles/tokens.css";
import "./globals.css";
import { PRE_PAINT_THEME } from "../features/preferences/prePaint";
import { PreferencesApplier } from "../store/PreferencesApplier";
import { ThemeOverride } from "../shell/ThemeOverride";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "MOSAIC OS (simulated prototype)",
  description: "A simulated web prototype of MOSAIC OS. Nothing here is real.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geist.variable} ${jetbrains.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: PRE_PAINT_THEME }} /></head>
      <body><PreferencesApplier /><ThemeOverride />{children}</body>
    </html>
  );
}
