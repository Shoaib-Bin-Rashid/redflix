import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'KholaPorda', template: '%s | KholaPorda' },
  description: 'Open films that fit into your data pack.',
  icons: { icon: '/icon.svg' },
};
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: '#12100d',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection(); // the script nonce in proxy.ts differs per request, so no page can be prebuilt
  return <html lang="en"><body className="min-h-dvh antialiased">{children}</body></html>;
}
