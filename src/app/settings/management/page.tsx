import type { Metadata } from 'next';
import ManagementSettingsPageClient from './page-client';

export const metadata: Metadata = {
  title: 'Management - Lumy',
};

export default function ManagementSettingsPage() {
  return <ManagementSettingsPageClient />;
}
