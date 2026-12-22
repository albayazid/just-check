"use client";

import ChatSidebar from "@/components/sidebar";
import BrandHeader from "@/components/common/brand-header";
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { usePathname } from 'next/navigation';

/**
 * The chat workspace owns a persistent header across home, temporary and
 * saved chats. Other routes use the default brand header below.
 */
function routeOwnsHeader(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === '/' ||
    pathname === '/chats/temporary' ||
    /^\/chats\/[a-f0-9-]{36}$/i.test(pathname)
  );
}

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
        {routeOwnsHeader(pathname) ? (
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
