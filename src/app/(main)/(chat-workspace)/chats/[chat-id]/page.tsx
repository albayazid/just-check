import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { validate } from 'uuid';

export const metadata: Metadata = {
  title: 'Chat - Lumy',
};

export default async function ChatPage({ params }: PageProps<'/chats/[chat-id]'>) {
  if (!validate((await params)['chat-id'])) notFound();
  return null;
}
