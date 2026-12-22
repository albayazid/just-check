'use client';

import { useAuth } from '@clerk/nextjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useEffect, useState, type ReactNode } from 'react';
import { removeCachedHistory } from '@/lib/conversation-history/conversation-cache';

export function QueryProvider({ children }: { children: ReactNode }) {
  const { userId, isLoaded } = useAuth();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 0, // Always fetch fresh data
            refetchOnWindowFocus: true,
          },
        },
      })
  );

  // The root provider outlives the workspace, including sign-out from settings.
  useEffect(() => {
    if (!isLoaded) return;
    removeCachedHistory(queryClient, { exceptUserId: userId });
  }, [isLoaded, queryClient, userId]);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} />
      )}
    </QueryClientProvider>
  );
}
