import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { validate } from 'uuid';

export const metadata: Metadata = {
  title: 'Folder - Lumy',
};

export default async function FolderDetailPage({ params }: PageProps<'/folders/[folderId]'>) {
  if (!validate((await params).folderId)) notFound();
  return null;
}
