'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Menu } from 'lucide-react';
import type { ReactNode } from 'react';
import { APP_BRAND_LOGO_URL, APP_BRAND_NAME } from '@/lib/branding-constants';
import { useSidebar } from '@/components/ui/sidebar';

interface BrandHeaderProps {
  /** Replaces the home link once a conversation starts. */
  identity?: ReactNode;
  children?: ReactNode;
}

function BrandLink() {
  return (
    <Link
      href="/"
      className="flex select-none items-center gap-2 rounded-lg bg-transparent px-2 py-1 transition-colors hover:bg-accent hover:text-accent-foreground"
    >
      <Image
        src={APP_BRAND_LOGO_URL}
        alt={`${APP_BRAND_NAME} Logo`}
        width={32}
        height={32}
        className="h-8 w-8"
        priority
      />
      <span className="text-xl font-bold text-foreground/90 transition-colors md:text-2xl">
        {APP_BRAND_NAME}
      </span>
    </Link>
  );
}

export default function BrandHeader({ identity, children }: BrandHeaderProps) {
  const { toggleSidebar } = useSidebar();

  return (
    <header className="flex h-header-height shrink-0 items-center bg-background px-1 text-foreground sm:px-2">
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={toggleSidebar}
          className="shrink-0 p-2 text-foreground hover:text-foreground/80 md:hidden"
          aria-label="Toggle Sidebar"
        >
          <Menu size={24} />
        </button>
        {identity ?? <BrandLink />}
        {children && <div className="ml-auto flex shrink-0 items-center gap-1">{children}</div>}
      </div>
    </header>
  );
}
