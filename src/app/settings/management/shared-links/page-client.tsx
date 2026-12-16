"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight, Copy, Ellipsis, ExternalLink, Link2, Link2Off,
  Loader2, MessageSquare, Search,
} from "lucide-react";
import { toast } from "sonner";
import { getShareMode } from "@/components/chat/share-modes";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useRevokeShare, useSharedLinks } from "@/hooks/use-shares";
import type { SharedLink } from "@/lib/sharing/types";
import { copyToClipboard } from "@/lib/utils/clipboard";

const shareDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const SEARCH_DELAY_MS = 300;
const UNTITLED = "Untitled conversation";

function SharedLinkRow({ link, onRevoke }: { link: SharedLink; onRevoke: () => void }) {
  const title = link.title || UNTITLED;
  const { label } = getShareMode(link.shareMode);
  const path = `/share/${link.token}`;

  async function copyLink() {
    try {
      await copyToClipboard(`${window.location.origin}${path}`);
      toast.success("Link copied");
    } catch {
      toast.error("Failed to copy link");
    }
  }

  return (
    <li className="flex items-center gap-2 px-3 py-4 sm:px-4">
      <a
        href={path}
        target="_blank"
        rel="noopener noreferrer"
        className="group min-w-0 flex-1 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
      >
        <div className="flex items-center gap-1 text-sm font-medium">
          <span className="sr-only">View shared chat: </span>
          <span className="truncate group-hover:underline" title={title}>{title}</span>
          <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only"> (opens in a new tab)</span>
        </div>
        <div className="mt-1 flex flex-col text-xs text-muted-foreground sm:flex-row sm:gap-2">
          <span>{label}</span>
          <span aria-hidden className="hidden sm:inline">·</span>
          <time dateTime={link.createdAt} className="tabular-nums">
            Shared {shareDate.format(new Date(link.createdAt))}
          </time>
        </div>
      </a>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Actions for ${title}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={copyLink}>
            <Copy /> Copy link
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={path} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> View shared chat
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/chats/${link.conversationId}`}>
              <MessageSquare /> Open original chat
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onRevoke}>
            <Link2Off /> Revoke link
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export default function SharedLinksPageClient() {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<SharedLink | "all" | null>(null);
  const query = useSharedLinks(search);
  const revoke = useRevokeShare();
  const links = query.data?.pages.flatMap((page) => page.links) ?? [];
  const loading = query.isPending || input.trim() !== search;
  const failed = query.isError && !query.isFetchNextPageError;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input]);

  function confirmRevoke() {
    if (!target || revoke.isPending) return;
    revoke.mutate(
      target === "all" ? "all" : { conversationId: target.conversationId, shareId: target.id },
      {
        onSuccess: () => {
          setTarget(null);
          toast.success(target === "all" ? "All shared links revoked" : "Link revoked");
        },
        onError: () => toast.error(target === "all" ? "Couldn’t revoke all links. Try again." : "Couldn’t revoke this link. Try again."),
      },
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Shared Links</h1>
        {!search && !loading && !failed && links.length > 0 && (
          <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setTarget("all")}>
            <Link2Off /> Revoke all
          </Button>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Anyone with a link can view the chat as it was last shared.
      </p>

      <div className="relative my-5">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          className="pl-9"
          placeholder="Search by chat title"
          aria-label="Search by chat title"
          maxLength={200}
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
      </div>

      {loading ? (
        <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="size-4 motion-safe:animate-spin" /> Loading shared links…
        </p>
      ) : failed ? (
        <div role="alert" className="space-y-3 py-10 text-center text-sm">
          <p>Couldn’t load shared links.</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
        </div>
      ) : links.length === 0 ? (
        <div role="status" className="rounded-lg border border-dashed px-5 py-12 text-center">
          {search ? (
            <>
              <p className="font-medium">No matching links</p>
              <Button variant="link" className="text-foreground" onClick={() => setInput("")}>Clear search</Button>
            </>
          ) : (
            <>
              <Link2 className="mx-auto mb-3 size-6 text-muted-foreground" />
              <p className="font-medium">No active shared links</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Use Share in a chat to create a link. You can manage it here.
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {links.map((link) => (
              <SharedLinkRow key={link.id} link={link} onRevoke={() => setTarget(link)} />
            ))}
          </ul>
          {query.hasNextPage && (
            <div className="mt-4 text-center">
              {query.isFetchNextPageError && <p role="alert" className="mb-2 text-sm">Couldn’t load more links.</p>}
              <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => query.fetchNextPage()}>
                {query.isFetchingNextPage && <Loader2 className="motion-safe:animate-spin" />}
                {query.isFetchNextPageError ? "Try again" : "Load more"}
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={target !== null} onOpenChange={(open) => {
        if (!open && !revoke.isPending) setTarget(null);
      }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!revoke.isPending}>
          <DialogHeader>
            <DialogTitle>{target === "all" ? "Revoke all shared links?" : "Revoke this link?"}</DialogTitle>
            <DialogDescription>
              {target === "all"
                ? "Every link you’ve shared will stop working, including links to archived chats."
                : "This link will stop working."}
              {" "}Your chats and any copies others have already saved will stay intact.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={revoke.isPending} onClick={() => setTarget(null)}>Cancel</Button>
            <Button variant="destructive" disabled={revoke.isPending} onClick={confirmRevoke}>
              {revoke.isPending && <Loader2 className="motion-safe:animate-spin" />}
              {target === "all" ? "Revoke all" : "Revoke link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
