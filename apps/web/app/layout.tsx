import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { Shell } from '@/components/shell';
import './globals.css';

const manrope = localFont({
  src: './fonts/manrope-variable.ttf',
  variable: '--font-ui',
  weight: '200 800',
  display: 'swap',
});
const barlow = localFont({
  src: './fonts/barlow-condensed-black.ttf',
  variable: '--font-display',
  weight: '900',
  display: 'swap',
});

export const metadata: Metadata = { title: { default: 'Hiosis — Same games. Bigger possibilities.', template: '%s | Hiosis' }, description: 'Bridging Web2 gamers into Web3 gaming. Build your squad, discover tournaments and create a competitive identity with Hiosis, a product by Immortalz Gaming.' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="en" className={`${manrope.variable} ${barlow.variable}`}><body><Shell>{children}</Shell></body></html>; }
