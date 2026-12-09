import type { Metadata } from "next";
import localFont from "next/font/local";
import { Landing } from "./landing";

const geist = localFont({ src: "../fonts/Geist-Variable.woff2", variable: "--font-geist", weight: "100 900", display: "swap" });
const geistMono = localFont({ src: "../fonts/GeistMono-Variable.woff2", variable: "--font-geist-mono", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: { absolute: "Hiosis · Every game has a crowd" },
  description: "Hiosis gives any game an esports scene: run the tournament, stream the match, let fans back their side and pay players from the result. Markets and payouts settle on Solana.",
};

export default function WaitlistPage() {
  return <div className={`${geist.variable} ${geistMono.variable}`}><Landing /></div>;
}
