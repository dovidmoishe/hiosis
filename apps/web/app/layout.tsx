import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './workspace-theme.css';

const instrumentSans = localFont({
  src: './fonts/instrument-sans-variable.woff2',
  variable: '--font-ui',
  weight: '400 700',
  display: 'swap',
});
export const metadata: Metadata = { title: { default: 'Hiosis — Same games. Bigger possibilities.', template: '%s | Hiosis' }, description: 'Bridging Web2 gamers into Web3 gaming. Build your squad, discover tournaments and create a competitive identity with Hiosis, a product by Immortalz Gaming.' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="en" className={instrumentSans.variable}><body>{children}</body></html>; }
