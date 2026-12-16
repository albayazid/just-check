import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { shareGetRatelimit, shareRevokeRatelimit } from '@/lib/ratelimit';
import { listSharedLinks, revokeShares } from '@/lib/sharing/share-service';

const querySchema = z.object({
  search: z.string().trim().max(200).default(''),
  // Both parts are interpolated into a PostgREST keyset filter.
  cursor: z.string().max(96).transform((value) => value.split(','))
    .pipe(z.tuple([z.iso.datetime({ offset: true }), z.uuid()])).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { success } = await shareGetRatelimit.limit(userId);
    if (!success) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const query = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!query.success) {
      return NextResponse.json({ error: 'Invalid search or cursor' }, { status: 400 });
    }

    const page = await listSharedLinks(userId, query.data);
    return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Error listing shared links:', error);
    return NextResponse.json({ error: 'Failed to load shared links' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { success } = await shareRevokeRatelimit.limit(userId);
    if (!success) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    if (req.nextUrl.searchParams.get('scope') !== 'all') {
      return NextResponse.json({ error: 'Expected scope=all' }, { status: 400 });
    }

    await revokeShares(userId, 'all');
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error revoking shared links:', error);
    return NextResponse.json({ error: 'Failed to revoke shared links' }, { status: 500 });
  }
}
