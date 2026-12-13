import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Space_Grotesk, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["500", "600", "700"],
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "NEXUS // Deriv Quant60 Algorithmic Trading & AI Calibration Terminal",
  description:
    "Institutional Deriv synthetic indices trading suite featuring 60 specialized bots, walk-forward AI calibration, live signal intelligence, autotrading, and multi-layered risk management.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="bg-[#080B10] text-[#F1F5F9] font-sans antialiased selection:bg-[#00E599]/25 selection:text-[#00E599]">
        {children}
      </body>
    </html>
  );
}
