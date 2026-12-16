import type { Metadata } from 'next';
import SharedLinksPageClient from './page-client';

export const metadata: Metadata = {
  title: 'Shared Links - Lumy',
};

export default function SharedLinksSettingsPage() {
  return <SharedLinksPageClient />;
}
