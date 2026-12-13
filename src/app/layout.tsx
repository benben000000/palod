import type { Metadata } from 'next';
import '@fontsource/bricolage-grotesque/latin-600.css';
import '@fontsource/bricolage-grotesque/latin-700.css';
import '@fontsource/bricolage-grotesque/latin-800.css';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Palod — Prepaid Sachet AI Desk for PH MSMEs',
  description: 'Pa-load ₱50 / 24h prepaid AI Action Cards for BIR bookkeeping, Taglish social commerce, and DOLE payroll.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F4F6F9] text-[#0F1D30] font-sans antialiased overflow-x-hidden">
        {children}
      </body>
    </html>
  );
}
