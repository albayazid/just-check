import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/supabase-client.server", () => ({
  getSupabaseAdminClient: vi.fn(),
}));
// Note: @/lib/subscription-utils.server is NOT mocked — getFolderLimit is a
// pure table lookup (no env read at module load), so it runs real.
import { getSupabaseAdminClient } from "@/lib/supabase-client.server";
import { createMockSupabaseClient, pgError, type SupabaseMockConfig } from "@/test/mocks/supabase";
import { buildFolder } from "@/test/factories";
import {
  getFolderLimitInfo,
  createFolder,
  updateFolder,
  deleteFolder,
  listFolders,
  moveConversationToFolder,
  getFolder,
} from "./folders";

function installSupabase(tables: SupabaseMockConfig["tables"] = {}, rpc: SupabaseMockConfig["rpc"] = {}) {
  const client = createMockSupabaseClient({ tables, rpc });
  vi.mocked(getSupabaseAdminClient).mockReturnValue(client as never);
  return client;
}

describe("getFolderLimitInfo", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns count, plan limit, and canCreate=true when under the limit", async () => {
    installSupabase({ conversation_folders: { data: null, error: null, count: 3 } });
    const result = await getFolderLimitInfo("user-1", "go_monthly");
    expect(result).toEqual({ count: 3, limit: 10, canCreate: true });
  });

  it("reports canCreate=false when count equals the limit", async () => {
    installSupabase({ conversation_folders: { data: null, error: null, count: 10 } });
    const result = await getFolderLimitInfo("user-1", "go_monthly");
    expect(result.canCreate).toBe(false);
  });

  it("falls back to the free limit for an unknown plan", async () => {
    installSupabase({ conversation_folders: { data: null, error: null, count: 0 } });
    const result = await getFolderLimitInfo("user-1", "mystery_plan");
    expect(result.limit).toBe(2); // free fallback
  });

  it("rethrows count errors", async () => {
    installSupabase({ conversation_folders: { data: null, error: pgError("XX", "count fail") } });
    await expect(getFolderLimitInfo("user-1", "free")).rejects.toThrowError(/count fail/);
  });
});

describe("createFolder", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    { color: "#3b82f6", storedColor: "#3b82f6" },
    { color: "", storedColor: null },
    { color: undefined, storedColor: null },
  ])("returns the RPC ID and inserted fields without a follow-up read (color: $color)", async ({ color, storedColor }) => {
    const id = crypto.randomUUID();
    const client = installSupabase({}, { create_folder_with_limit: { data: id, error: null } });

    const result = await createFolder({ clerkUserId: "user-1", name: "  Personal  ", color, planId: "free" });
    expect(result).toEqual({ id, clerk_user_id: "user-1", name: "Personal", color: storedColor });
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("create_folder_with_limit", {
      p_clerk_user_id: "user-1", p_name: "Personal", p_color: storedColor, p_max_folders: 2,
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it.each([null, "invalid", 123])("rejects an invalid RPC result (%s) without repeating the insert", async data => {
    const client = installSupabase({}, { create_folder_with_limit: { data, error: null } });
    await expect(createFolder({ clerkUserId: "user-1", name: "Personal", planId: "free" }))
      .rejects.toThrow(/invalid folder ID/);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.from).not.toHaveBeenCalled();
  });

  it("throws the limit-reached message verbatim when the RPC reports it", async () => {
    installSupabase(
      { conversation_folders: { data: null, error: null } },
      { create_folder_with_limit: { data: null, error: pgError("P0001", "Folder limit reached") } },
    );
    await expect(
      createFolder({ clerkUserId: "user-1", name: "X", planId: "free" }),
    ).rejects.toThrowError(/Folder limit reached/);
  });

  it("maps a 23505 unique violation to 'A folder with this name already exists'", async () => {
    installSupabase(
      { conversation_folders: { data: null, error: null } },
      { create_folder_with_limit: { data: null, error: pgError("23505", "dup") } },
    );
    await expect(
      createFolder({ clerkUserId: "user-1", name: "dup", planId: "free" }),
    ).rejects.toThrowError(/A folder with this name already exists/);
  });
});

describe("updateFolder", () => {
  beforeEach(() => vi.clearAllMocks());

  it("updates and returns the folder", async () => {
    const updated = buildFolder({ name: "Renamed" });
    installSupabase({ conversation_folders: { data: updated, error: null } });

    const result = await updateFolder({ folderId: "f1", clerkUserId: "user-1", name: "Renamed" });
    expect(result).toEqual(updated);
  });

  it("throws 'Folder not found' when the update returns no data", async () => {
    installSupabase({ conversation_folders: { data: null, error: null } });
    await expect(
      updateFolder({ folderId: "ghost", clerkUserId: "user-1", name: "X" }),
    ).rejects.toThrowError(/Folder not found/);
  });

  it("maps a 23505 on update to the duplicate-name message", async () => {
    installSupabase({ conversation_folders: { data: null, error: pgError("23505", "dup") } });
    await expect(
      updateFolder({ folderId: "f1", clerkUserId: "user-1", name: "dup" }),
    ).rejects.toThrowError(/A folder with this name already exists/);
  });
});

describe("deleteFolder", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes the folder and chats in one RPC and returns the history IDs", async () => {
    const client = installSupabase({}, {
      delete_folder_with_conversations: { data: ["first", "second"], error: null },
    });

    await expect(deleteFolder("f1", "user-1")).resolves.toEqual(["first", "second"]);
    expect(client.rpc).toHaveBeenCalledWith("delete_folder_with_conversations", {
      p_folder_id: "f1", p_clerk_user_id: "user-1",
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("throws when the folder delete errors", async () => {
    installSupabase({}, {
      delete_folder_with_conversations: { data: null, error: pgError("XX", "nope") },
    });
    await expect(deleteFolder("f1", "user-1")).rejects.toThrowError(/Failed to delete folder/);
  });
});

describe("listFolders", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the folders array, defaulting to [] when data is null", async () => {
    installSupabase({ conversation_folders: { data: null, error: null } });
    expect(await listFolders({ clerkUserId: "user-1" })).toEqual([]);
  });

  it("returns the fetched folders", async () => {
    const folders = [buildFolder({ id: "a" }), buildFolder({ id: "b" })];
    installSupabase({ conversation_folders: { data: folders, error: null } });
    expect(await listFolders({ clerkUserId: "user-1" })).toEqual(folders);
  });
});

describe("moveConversationToFolder", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws 'Folder not found' when the target folder does not exist", async () => {
    installSupabase({
      conversations: { data: null, error: pgError("P0002", "Folder unavailable") },
    });

    await expect(
      moveConversationToFolder({ conversationId: "c1", folderId: "ghost", clerkUserId: "user-1" }),
    ).rejects.toThrowError(/Folder not found/);
  });

  it.each(["f1", null])("moves to %s with one guarded update and no preliminary lookup", async folderId => {
    installSupabase({ conversations: { data: { id: "c1" }, error: null } });

    await expect(
      moveConversationToFolder({ conversationId: "c1", folderId, clerkUserId: "user-1" }),
    ).resolves.toBeUndefined();

    const client = vi.mocked(getSupabaseAdminClient).mock.results[0]?.value as ReturnType<typeof createMockSupabaseClient>;
    expect(client.from).toHaveBeenCalledTimes(1);
    const chats = client.from("conversations");
    expect(chats.update).toHaveBeenCalledWith({ folder_id: folderId });
    expect(chats.eq).toHaveBeenCalledWith("is_temporary", false);
    expect(chats.eq).toHaveBeenCalledWith("clerk_user_id", "user-1");
    expect(chats.is).toHaveBeenCalledWith("deleted_at", null);
  });
});

describe("getFolder", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the folder when found", async () => {
    const folder = buildFolder();
    installSupabase({ conversation_folders: { data: folder, error: null } });
    expect(await getFolder("f1", "user-1")).toEqual(folder);
  });

  it("returns null when not found (error or missing data)", async () => {
    installSupabase({ conversation_folders: { data: null, error: pgError("PGRST116") } });
    expect(await getFolder("ghost", "user-1")).toBeNull();
  });

  it("keeps a database failure distinct from a missing destination", async () => {
    installSupabase({ conversation_folders: { data: null, error: pgError("XX", "offline") } });
    await expect(getFolder("f1", "user-1")).rejects.toThrowError(/offline/);
  });
});
