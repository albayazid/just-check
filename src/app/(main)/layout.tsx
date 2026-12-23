"use client";

import ChatSidebar from "@/components/sidebar";
import BrandHeader from "@/components/common/brand-header";
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { usePathname } from 'next/navigation';
import { isChatWorkspacePath } from '@/hooks/use-active-chat-id';

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const pathname = usePathname();

  return (
    <SidebarProvider>
      <ChatSidebar />
      <SidebarInset className="flex h-dvh flex-col overflow-hidden">
        {isChatWorkspacePath(pathname) ? (
          /*
           * The page renders its own header as the first child of a full-height
           * flex column and owns the scroll area below it.
           */
          children
        ) : (
          <>
            <BrandHeader />
            <div className="grow overflow-y-auto">{children}</div>
          </>
        )}
      </SidebarInset>
    </SidebarProvider>
  );
}
