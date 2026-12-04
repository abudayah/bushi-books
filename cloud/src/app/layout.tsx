import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@cloudscape-design/global-styles/index.css';

export const metadata: Metadata = {
  title: 'Bushi Books Cloud Admin · BETA',
  description: 'Bushi Books internal operations & API console (Beta)',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}