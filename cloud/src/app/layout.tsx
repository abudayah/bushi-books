import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@cloudscape-design/global-styles/index.css';

export const metadata: Metadata = {
  title: 'Bushi Books Cloud Admin',
  description: 'Bushi Books internal operations & API console',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}