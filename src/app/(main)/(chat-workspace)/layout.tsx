import type { ReactNode } from 'react';
import ChatWorkspace from './page-client';

// Pages own route metadata. Keep the live workspace above the page boundary.
export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ChatWorkspace />
      {children}
    </>
  );
}
