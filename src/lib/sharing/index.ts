/**
 * Sharing Module
 *
 * Public API for the frozen snapshot sharing system.
 */

export type {
  ShareMode,
  CreateShareInput,
  CreateShareResult,
  RefreshShareInput,
  ShareConversationView,
  SharedLink,
  SharedLinksPage,
  SharedMessageView,
  PublicShareView,
  StoredSharedConversation,
  StoredSharedMessage,
} from './types';

export {
  createShareSnapshot,
  refreshShare,
  getPublicShare,
  getShareForConversation,
  listSharedLinks,
  revokeShares,
  forkSharedConversation,
  resolveShareAttachment,
} from './share-service';
