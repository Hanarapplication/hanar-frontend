'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabaseClient';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  RotateCcw,
  Search,
  Send,
  ShieldBan,
  Trash2,
  User,
  Flag,
  X,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import { AppDialogView, confirmDialog } from '@/components/AppDialog';

type MessageRow = {
  id: string;
  sender_user_id: string;
  recipient_user_id: string;
  body: string;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_mime?: string | null;
  attachment_size?: number | null;
  created_at: string;
  read_at?: string | null;
  recipient_entity_type?: 'user' | 'business' | 'organization' | null;
  recipient_entity_id?: string | null;
  recipient_entity_label?: string | null;
  /** Persisted display name for the sender (works when cross-table profile queries are RLS-limited). */
  sender_label?: string | null;
  /** Client-only optimistic state. */
  _clientStatus?: 'sending' | 'failed';
  _clientError?: string;
  _retryPayload?: {
    text: string;
    attachment: File | null;
    itemPreview: ItemPreviewContext | null;
    intentMeta: {
      entityType: 'user' | 'business' | 'organization';
      entityId: string | null;
      entityLabel: string;
    } | null;
  };
};

type ConversationPreview = {
  peerId: string;
  label: string;
  latestMessage: MessageRow;
  unreadCount: number;
};

type RecipientIntent =
  | { userId: string; label: string; entityType: 'user' | 'business' | 'organization'; entityId: string | null }
  | null;

type ItemPreviewContext = {
  url: string;
  title: string;
  imageUrl: string | null;
  price?: string | null;
  description?: string | null;
};

const PAGE_SIZE = 200;
const THREAD_PAGE_SIZE = 30;
const ITEM_REF_PREFIX = '[ITEM_REF]';
const DM_PEER_LABEL_CACHE = 'hanar.dm.peerLabels';

const shortUser = (userId: string) => `User ${userId.slice(0, 6)}`;

function stripAtHandle(raw: string | null | undefined): string {
  return String(raw || '').trim().replace(/^@+/, '');
}

function registeredAccountDisplayName(row: {
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  const full = String(row.full_name || '').trim();
  if (full) return full;
  const first = String(row.first_name || '').trim();
  const last = String(row.last_name || '').trim();
  return `${first} ${last}`.trim();
}

function isShortUserPlaceholderLabel(s: string): boolean {
  return /^User\s+[0-9a-f-]{4,12}$/i.test(s.trim());
}

function preferRicherDisplayName(prev: string | undefined, incoming: string): string {
  const p = (prev || '').trim();
  const n = (incoming || '').trim();
  if (!p) return n;
  if (!n) return p;
  if (p === n) return n;
  if (isShortUserPlaceholderLabel(p) && !isShortUserPlaceholderLabel(n)) return n;
  if (isShortUserPlaceholderLabel(n) && !isShortUserPlaceholderLabel(p)) return p;
  const pSpace = /\s/.test(p);
  const nSpace = /\s/.test(n);
  if (pSpace && !nSpace) return p;
  if (nSpace && !pSpace) return n;
  return n;
}

function readDmPeerLabelCache(viewerId: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(`${DM_PEER_LABEL_CACHE}.${viewerId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function writeDmPeerLabelCache(viewerId: string, map: Record<string, string>) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${DM_PEER_LABEL_CACHE}.${viewerId}`, JSON.stringify(map));
  } catch {
    /* ignore quota / private mode */
  }
}

function makeConversationTopic(a: string, b: string): string {
  return a < b ? `dm-live:${a}:${b}` : `dm-live:${b}:${a}`;
}

function MessagesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { effectiveLang } = useLanguage();

  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'inbox' | 'chat'>('inbox');
  const [draft, setDraft] = useState('');
  const [selectedAttachment, setSelectedAttachment] = useState<File | null>(null);
  const [selectedAttachmentPreviewUrl, setSelectedAttachmentPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [peerLabels, setPeerLabels] = useState<Record<string, string>>({});
  const [peerAvatarUrls, setPeerAvatarUrls] = useState<Record<string, string>>({});
  const [peerProfileLinks, setPeerProfileLinks] = useState<Record<string, string>>({});
  const [openMenuPeerId, setOpenMenuPeerId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [actionPeerId, setActionPeerId] = useState<string | null>(null);
  const [deleteConfirmPeerId, setDeleteConfirmPeerId] = useState<string | null>(null);
  const [blockOptionsPeerId, setBlockOptionsPeerId] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [lightboxImageAlt, setLightboxImageAlt] = useState<string>('Image');
  const [lightboxVisible, setLightboxVisible] = useState(false);
  const [itemPreviewPopup, setItemPreviewPopup] = useState<ItemPreviewContext | null>(null);
  const [itemPreviewPopupVisible, setItemPreviewPopupVisible] = useState(false);
  const [itemPreviewActionContext, setItemPreviewActionContext] = useState<ItemPreviewContext | null>(null);
  const [itemPreviewActionVisible, setItemPreviewActionVisible] = useState(false);
  const [intent, setIntent] = useState<RecipientIntent>(null);
  const [pendingItemPreview, setPendingItemPreview] = useState<ItemPreviewContext | null>(null);
  const [visibleThreadCount, setVisibleThreadCount] = useState(THREAD_PAGE_SIZE);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // Inbox UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread'>('all');

  // Live realtime state
  const [liveStatus, setLiveStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [onlinePeerIds, setOnlinePeerIds] = useState<Set<string>>(() => new Set());
  const [peerTyping, setPeerTyping] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [unseenBelowCount, setUnseenBelowCount] = useState(0);

  // Refs for stable realtime callbacks without channel teardown
  const intentRef = useRef<RecipientIntent>(null);
  intentRef.current = intent;
  const messagesRef = useRef<MessageRow[]>([]);
  messagesRef.current = messages;
  const selectedPeerIdRef = useRef<string | null>(null);
  selectedPeerIdRef.current = selectedPeerId;
  const clearMapRef = useRef<Map<string, number>>(new Map());
  const hydratedPeerIdsRef = useRef<Set<string>>(new Set());
  const activeLiveChannelRef = useRef<RealtimeChannel | null>(null);
  const lastTypingEmitRef = useRef(0);
  const peerTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markingReadRef = useRef<Set<string>>(new Set());
  const localObjectUrlsRef = useRef<Set<string>>(new Set());

  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const previousSelectedPeerRef = useRef<string | null>(null);
  const previousActiveMessagesCountRef = useRef(0);
  const lightboxCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemPreviewCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemPreviewActionCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollThreadToBottom = useCallback((smooth = false) => {
    const node = threadScrollRef.current;
    if (!node) return;
    if (smooth) {
      node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
    } else {
      node.scrollTop = node.scrollHeight;
    }
    setShowScrollBottom(false);
    setUnseenBelowCount(0);
    shouldStickToBottomRef.current = true;
  }, []);

  const scheduleScrollThreadToBottom = useCallback(
    (smooth = false) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollThreadToBottom(smooth);
        });
      });
    },
    [scrollThreadToBottom]
  );

  // Clean up any local object URLs on unmount
  useEffect(() => {
    const urls = localObjectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!selectedAttachment || !String(selectedAttachment.type || '').startsWith('image/')) {
      setSelectedAttachmentPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(selectedAttachment);
    setSelectedAttachmentPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedAttachment]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  const isVisibleAfterClear = useCallback((activeUserId: string, row: MessageRow) => {
    const peerId = row.sender_user_id === activeUserId ? row.recipient_user_id : row.sender_user_id;
    const clearedAtTs = clearMapRef.current.get(String(peerId));
    if (!clearedAtTs) return true;
    const messageTs = new Date(row.created_at).getTime();
    if (Number.isNaN(messageTs)) return true;
    return messageTs > clearedAtTs;
  }, []);

  const upsertMessage = useCallback(
    (incoming: MessageRow, replaceLocalId?: string) => {
      setMessages((prev) => {
        let next = prev;
        if (replaceLocalId) {
          next = next.filter((m) => m.id !== replaceLocalId);
        }
        const idx = next.findIndex((m) => m.id === incoming.id);
        if (idx !== -1) {
          const existing = next[idx];
          const merged: MessageRow = {
            ...existing,
            ...incoming,
            // Preserve read_at once set so out-of-order events don't regress blue checks
            read_at: incoming.read_at || existing.read_at || null,
            _clientStatus: undefined,
            _clientError: undefined,
            _retryPayload: undefined,
          };
          const copy = next.slice();
          copy[idx] = merged;
          return copy;
        }
        return [incoming, ...next];
      });
    },
    []
  );

  const loadMessages = useCallback(async (activeUserId: string): Promise<MessageRow[]> => {
    const baseSelect =
      'id, sender_user_id, recipient_user_id, body, attachment_url, attachment_name, attachment_mime, attachment_size, created_at, read_at, recipient_entity_type, recipient_entity_id, recipient_entity_label';

    const fetchDm = async (select: string) =>
      supabase
        .from('direct_messages')
        .select(select)
        .or(`sender_user_id.eq.${activeUserId},recipient_user_id.eq.${activeUserId}`)
        .order('created_at', { ascending: false })
        .limit(PAGE_SIZE);

    const [firstMsgRes, clearsRes] = await Promise.all([
      fetchDm(`${baseSelect}, sender_label`),
      supabase
        .from('message_conversation_clears')
        .select('peer_id, cleared_at')
        .eq('user_id', activeUserId),
    ]);

    let messagesRes = firstMsgRes;
    if (messagesRes.error) {
      const hint = `${messagesRes.error.message || ''} ${(messagesRes.error as { details?: string }).details || ''} ${(messagesRes.error as { hint?: string }).hint || ''}`.toLowerCase();
      const looksLikeMissingSenderLabel =
        hint.includes('sender_label') ||
        hint.includes('schema cache') ||
        (hint.includes('column') && hint.includes('does not exist'));
      if (looksLikeMissingSenderLabel) {
        const fallback = await fetchDm(baseSelect);
        if (!fallback.error) {
          messagesRes = fallback;
        }
      }
    }

    const { data, error: fetchError } = messagesRes;
    const { data: clearRows, error: clearError } = clearsRes;

    const clearMap = new Map<string, number>();
    if (!clearError) {
      for (const row of (clearRows || []) as Array<{ peer_id: string; cleared_at: string }>) {
        const ts = new Date(row.cleared_at).getTime();
        if (!Number.isNaN(ts)) clearMap.set(String(row.peer_id), ts);
      }
    }
    clearMapRef.current = clearMap;

    const msgRows = Array.isArray(data) ? (data as unknown as MessageRow[]) : [];
    const filtered = msgRows.filter((row) => {
      const peerId =
        row.sender_user_id === activeUserId ? row.recipient_user_id : row.sender_user_id;
      const clearedAtTs = clearMap.get(String(peerId));
      if (!clearedAtTs) return true;
      const messageTs = new Date(row.created_at).getTime();
      if (Number.isNaN(messageTs)) return true;
      return messageTs > clearedAtTs;
    });

    if (fetchError) {
      setError(fetchError.message || 'Failed to load messages');
      return [];
    }

    setMessages((prev) => {
      // Keep any in-flight optimistic or failed local messages across background syncs
      const localPending = prev.filter(
        (m) => m._clientStatus === 'sending' || m._clientStatus === 'failed'
      );
      if (localPending.length === 0) return filtered;
      const serverIds = new Set(filtered.map((r) => r.id));
      const kept = localPending.filter((m) => !serverIds.has(m.id));
      return [...kept, ...filtered];
    });
    setError(null);
    return filtered;
  }, []);

  const resolveIntentFromQuery = useCallback(async (): Promise<RecipientIntent> => {
    const targetType = (searchParams.get('targetType') || '').toLowerCase();
    const targetId = searchParams.get('targetId') || '';
    if (!targetType || !targetId) return null;

    if (targetType === 'user') {
      const { data: reg } = await supabase
        .from('registeredaccounts')
        .select('full_name, first_name, last_name, username')
        .eq('user_id', targetId)
        .maybeSingle();
      const display = reg ? registeredAccountDisplayName(reg) : '';
      const handle = reg?.username ? stripAtHandle(reg.username) : '';
      const label = display || handle || shortUser(targetId);
      return { userId: targetId, label, entityType: 'user', entityId: targetId };
    }

    if (targetType === 'business') {
      const { data } = await supabase
        .from('businesses')
        .select('id, owner_id, business_name')
        .eq('id', targetId)
        .maybeSingle();
      if (!data?.owner_id) return null;
      return {
        userId: String(data.owner_id),
        label: data.business_name || 'Business',
        entityType: 'business',
        entityId: data.id,
      };
    }

    if (targetType === 'organization') {
      const { data } = await supabase
        .from('organizations')
        .select('id, user_id, full_name, username')
        .eq('id', targetId)
        .maybeSingle();
      if (!data?.user_id) return null;
      return {
        userId: String(data.user_id),
        label: data.full_name || data.username || 'Organization',
        entityType: 'organization',
        entityId: data.id,
      };
    }

    return null;
  }, [searchParams]);

  const resolveItemPreviewFromQuery = useCallback((): ItemPreviewContext | null => {
    const itemUrl = (searchParams.get('itemUrl') || '').trim();
    if (!itemUrl) return null;
    const itemTitle = (searchParams.get('itemTitle') || 'Listing').trim();
    const itemImage = (searchParams.get('itemImage') || '').trim();
    const itemPrice = (searchParams.get('itemPrice') || '').trim();
    const itemDescription = (searchParams.get('itemDescription') || '').trim();
    return {
      url: itemUrl,
      title: itemTitle || 'Listing',
      imageUrl: itemImage || null,
      price: itemPrice || null,
      description: itemDescription || null,
    };
  }, [searchParams]);

  const parseItemReference = useCallback((text: string) => {
    if (!text.startsWith(ITEM_REF_PREFIX)) return null;
    const bodyWithoutPrefix = text.slice(ITEM_REF_PREFIX.length);
    const firstLineBreak = bodyWithoutPrefix.indexOf('\n');
    const jsonText =
      firstLineBreak === -1 ? bodyWithoutPrefix.trim() : bodyWithoutPrefix.slice(0, firstLineBreak).trim();
    if (!jsonText) return null;
    try {
      const parsed = JSON.parse(jsonText) as {
        url?: string;
        title?: string;
        imageUrl?: string | null;
        price?: string | null;
        description?: string | null;
      };
      const url = String(parsed.url || '').trim();
      if (!url) return null;
      const title = String(parsed.title || 'Listing').trim() || 'Listing';
      const imageUrl = parsed.imageUrl ? String(parsed.imageUrl).trim() : null;
      const price = parsed.price ? String(parsed.price).trim() : null;
      const description = parsed.description ? String(parsed.description).trim() : null;
      const messageText =
        firstLineBreak === -1 ? '' : bodyWithoutPrefix.slice(firstLineBreak + 1).trimStart();
      return {
        reference: {
          url,
          title,
          imageUrl: imageUrl || null,
          price: price || null,
          description: description || null,
        },
        messageText,
      };
    } catch {
      return null;
    }
  }, []);

  const encodeBodyWithItemReference = useCallback((context: ItemPreviewContext, messageText: string) => {
    const metadata = JSON.stringify({
      url: context.url,
      title: context.title,
      imageUrl: context.imageUrl || null,
      price: context.price || null,
      description: context.description || null,
    });
    const normalizedMessage = messageText.trim();
    return `${ITEM_REF_PREFIX}${metadata}${normalizedMessage ? `\n${normalizedMessage}` : ''}`;
  }, []);

  const toPublicStorageUrl = useCallback((bucket: string, path: string) => {
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    if (!base) return path;
    return `${base}/storage/v1/object/public/${bucket}/${path}`;
  }, []);

  const normalizeAvatarUrl = useCallback(
    (value: string | null | undefined, buckets: string[] = []) => {
      if (!value) return '';
      const trimmed = String(value).trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
      if (buckets.length === 0) return trimmed;
      return toPublicStorageUrl(buckets[0], trimmed);
    },
    [toPublicStorageUrl]
  );

  const peerIdsHydrationKey = useMemo(() => {
    if (!userId) return '';
    const peers = new Set<string>();
    for (const m of messages) {
      const peerId = m.sender_user_id === userId ? m.recipient_user_id : m.sender_user_id;
      if (peerId) peers.add(peerId);
    }
    if (intent?.userId) peers.add(intent.userId);
    return Array.from(peers).sort().join('|');
  }, [userId, messages, intent?.userId]);

  const hydratePeerLabels = useCallback(
    async (activeUserId: string, rows: MessageRow[], extraPeerIds: string[] = []) => {
      const idSet = new Set<string>();
      for (const m of rows) {
        const peerId = m.sender_user_id === activeUserId ? m.recipient_user_id : m.sender_user_id;
        if (peerId) idSet.add(peerId);
      }
      for (const x of extraPeerIds) {
        if (x) idSet.add(x);
      }
      const ids = Array.from(idSet);
      if (ids.length === 0) return;

      const [profilesRes, regRes, orgRes, bizRes] = await Promise.all([
        supabase.from('profiles').select('id, username, profile_pic_url').in('id', ids),
        supabase
          .from('registeredaccounts')
          .select('user_id, username, full_name, first_name, last_name')
          .in('user_id', ids),
        supabase.from('organizations').select('user_id, full_name, username, logo_url').in('user_id', ids),
        supabase
          .from('businesses')
          .select('owner_id, business_name, logo_url, slug, created_at')
          .in('owner_id', ids)
          .order('created_at', { ascending: false }),
      ]);

      const labelById: Record<string, string> = {};
      const avatarById: Record<string, string> = {};
      const profileLinkById: Record<string, string> = {};

      const bizByOwner = new Map<
        string,
        { business_name?: string | null; logo_url?: string | null; slug?: string | null }
      >();
      for (const row of (bizRes.data || []) as Array<{
        owner_id: string;
        business_name?: string | null;
        logo_url?: string | null;
        slug?: string | null;
      }>) {
        const oid = String(row.owner_id);
        if (!bizByOwner.has(oid)) bizByOwner.set(oid, row);
      }

      const orgByUserId = new Map<
        string,
        { full_name?: string | null; username?: string | null; logo_url?: string | null }
      >();
      for (const row of (orgRes.data || []) as Array<{
        user_id: string;
        full_name?: string | null;
        username?: string | null;
        logo_url?: string | null;
      }>) {
        orgByUserId.set(String(row.user_id), row);
      }

      const regByUserId = new Map<
        string,
        { username?: string | null; full_name?: string | null; first_name?: string | null; last_name?: string | null }
      >();
      for (const row of (regRes.data || []) as Array<{
        user_id: string;
        username?: string | null;
        full_name?: string | null;
        first_name?: string | null;
        last_name?: string | null;
      }>) {
        regByUserId.set(String(row.user_id), row);
      }

      const profileById = new Map<string, { username?: string | null; profile_pic_url?: string | null }>();
      for (const row of (profilesRes.data || []) as Array<{
        id: string;
        username?: string | null;
        profile_pic_url?: string | null;
      }>) {
        profileById.set(String(row.id), row);
      }

      const labelFromDmRows: Record<string, string> = {};
      for (const m of rows) {
        if (m.sender_user_id === activeUserId) continue;
        const sl = String(m.sender_label || '').trim();
        if (!sl) continue;
        labelFromDmRows[m.sender_user_id] = preferRicherDisplayName(labelFromDmRows[m.sender_user_id], sl);
      }

      for (const id of ids) {
        const biz = bizByOwner.get(id);
        const bizName = String(biz?.business_name || '').trim();
        if (bizName) labelById[id] = bizName;
        else {
          const org = orgByUserId.get(id);
          const orgLabel =
            String(org?.full_name || '').trim() || (org?.username ? stripAtHandle(org.username) : '');
          if (orgLabel) labelById[id] = orgLabel;
          else {
            const reg = regByUserId.get(id);
            const person = reg ? registeredAccountDisplayName(reg) : '';
            const regHandle = reg?.username ? stripAtHandle(reg.username) : '';
            const prof = profileById.get(id);
            const profHandle = prof?.username ? stripAtHandle(prof.username) : '';
            labelById[id] = person || regHandle || profHandle || shortUser(id);
          }
        }
      }

      for (const id of ids) {
        const hint = labelFromDmRows[id];
        if (hint) labelById[id] = preferRicherDisplayName(labelById[id], hint);
        hydratedPeerIdsRef.current.add(id);
      }

      for (const row of (profilesRes.data || []) as Array<{ id: string; username?: string | null; profile_pic_url?: string | null }>) {
        const avatar = normalizeAvatarUrl(row.profile_pic_url, ['avatars']);
        if (avatar) avatarById[row.id] = avatar;
        const handle = row.username ? stripAtHandle(row.username) : '';
        if (handle) profileLinkById[row.id] = `/profile/${handle}`;
      }
      for (const row of (regRes.data || []) as Array<{ user_id: string; username?: string | null }>) {
        const handle = row.username ? stripAtHandle(row.username) : '';
        if (handle && !profileLinkById[row.user_id]) profileLinkById[row.user_id] = `/profile/${handle}`;
      }
      for (const row of (orgRes.data || []) as Array<{ user_id: string; username?: string | null; logo_url?: string | null }>) {
        const logo = normalizeAvatarUrl(row.logo_url, ['organization-uploads']);
        if (logo) avatarById[row.user_id] = logo;
        const handle = row.username ? stripAtHandle(row.username) : '';
        if (handle) profileLinkById[row.user_id] = `/organization/${handle}`;
      }
      for (const [oid, row] of bizByOwner) {
        if (!avatarById[oid]) {
          const logo = normalizeAvatarUrl(row.logo_url, ['business-uploads']);
          if (logo) avatarById[oid] = logo;
        }
        if (row.slug && !profileLinkById[oid]) profileLinkById[oid] = `/business/${row.slug}`;
      }

      setPeerLabels((prev) => {
        const cached = readDmPeerLabelCache(activeUserId);
        const mergedForStorage = { ...cached };
        const next: Record<string, string> = { ...prev };
        for (const id of ids) {
          const computed = labelById[id] ?? shortUser(id);
          const best = preferRicherDisplayName(
            preferRicherDisplayName(prev[id], cached[id]),
            computed
          );
          next[id] = best;
          mergedForStorage[id] = preferRicherDisplayName(cached[id], best);
        }
        writeDmPeerLabelCache(activeUserId, mergedForStorage);
        return next;
      });
      setPeerAvatarUrls((prev) => ({ ...prev, ...avatarById }));
      setPeerProfileLinks((prev) => ({ ...prev, ...profileLinkById }));
    },
    [normalizeAvatarUrl]
  );

  const runMessagesLoaded = useCallback(
    (activeUserId: string, rows: MessageRow[]) => {
      const extra = intentRef.current?.userId ? [intentRef.current.userId] : [];
      void hydratePeerLabels(activeUserId, rows, extra);
    },
    [hydratePeerLabels]
  );

  const markConversationAsRead = useCallback(async (activeUserId: string, peerId: string) => {
    if (markingReadRef.current.has(peerId)) return;
    const hasUnread = messagesRef.current.some(
      (m) => m.recipient_user_id === activeUserId && m.sender_user_id === peerId && !m.read_at
    );
    if (!hasUnread) return;

    markingReadRef.current.add(peerId);
    const nowIso = new Date().toISOString();

    // Optimistically mark read in local state so badge disappears immediately
    setMessages((prev) =>
      prev.map((msg) =>
        msg.recipient_user_id === activeUserId && msg.sender_user_id === peerId && !msg.read_at
          ? { ...msg, read_at: nowIso }
          : msg
      )
    );

    // Notify peer immediately via live broadcast channel
    const liveCh = activeLiveChannelRef.current;
    if (liveCh && selectedPeerIdRef.current === peerId) {
      void liveCh.send({
        type: 'broadcast',
        event: 'read_receipt',
        payload: { readerId: activeUserId, peerId, readAt: nowIso },
      });
    }

    try {
      await supabase
        .from('direct_messages')
        .update({ read_at: nowIso })
        .eq('recipient_user_id', activeUserId)
        .eq('sender_user_id', peerId)
        .is('read_at', null);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('messages:updated'));
      }
    } finally {
      markingReadRef.current.delete(peerId);
    }
  }, []);

  // Initial load
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) {
        router.replace('/login');
        return;
      }
      setUserId(user.id);
      const [resolvedIntent, rows] = await Promise.all([
        resolveIntentFromQuery(),
        loadMessages(user.id),
      ]);
      if (cancelled) return;
      const resolvedItemPreview = resolveItemPreviewFromQuery();
      setIntent(resolvedIntent);
      intentRef.current = resolvedIntent;
      setPendingItemPreview(resolvedItemPreview);
      runMessagesLoaded(user.id, rows);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [router, loadMessages, resolveIntentFromQuery, resolveItemPreviewFromQuery, runMessagesLoaded]);

  useEffect(() => {
    if (!userId) return;
    const cached = readDmPeerLabelCache(userId);
    const keys = Object.keys(cached);
    if (keys.length === 0) return;
    setPeerLabels((prev) => {
      const next = { ...prev };
      for (const k of keys) {
        next[k] = preferRicherDisplayName(prev[k], cached[k]);
      }
      return next;
    });
  }, [userId]);

  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    if (!userId) return;
    const extra = intent?.userId ? [intent.userId] : [];
    void hydratePeerLabels(userId, messagesRef.current, extra);
  }, [userId, peerIdsHydrationKey, intent?.userId, hydratePeerLabels]);
  /* eslint-enable react-hooks/exhaustive-deps */

  // Global inbox Postgres realtime subscription (STABLE: never tears down on conversation switch)
  useEffect(() => {
    if (!userId) return;

    const handleRealtimeRow = (payload: {
      eventType: string;
      new?: Record<string, unknown>;
      old?: Record<string, unknown>;
    }) => {
      if (payload.eventType === 'DELETE') {
        const deletedId = String(payload.old?.id || '');
        if (!deletedId) return;
        setMessages((prev) => prev.filter((m) => m.id !== deletedId));
        return;
      }

      const raw = payload.new as unknown as MessageRow | undefined;
      if (!raw?.id) return;
      if (!isVisibleAfterClear(userId, raw)) return;

      const isIncoming = raw.recipient_user_id === userId;
      const peerId = isIncoming ? raw.sender_user_id : raw.recipient_user_id;
      const activePeer = selectedPeerIdRef.current;

      upsertMessage(raw);

      if (peerId && !hydratedPeerIdsRef.current.has(peerId)) {
        void hydratePeerLabels(userId, [raw], [peerId]);
      }

      if (payload.eventType === 'INSERT' && isIncoming) {
        if (activePeer === peerId) {
          void markConversationAsRead(userId, peerId);
          if (!shouldStickToBottomRef.current) {
            setUnseenBelowCount((c) => c + 1);
          }
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('messages:updated'));
        }
      }
    };

    const incomingChannel = supabase
      .channel(`messages-incoming-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'direct_messages',
          filter: `recipient_user_id=eq.${userId}`,
        },
        handleRealtimeRow
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setLiveStatus('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setLiveStatus('reconnecting');
        }
      });

    const outgoingChannel = supabase
      .channel(`messages-outgoing-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'direct_messages',
          filter: `sender_user_id=eq.${userId}`,
        },
        handleRealtimeRow
      )
      .subscribe();

    // Presence channel to show online peers live
    const presenceChannel = supabase.channel('dm-presence', {
      config: { presence: { key: userId } },
    });

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState();
        setOnlinePeerIds(new Set(Object.keys(state)));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await presenceChannel.track({ online_at: new Date().toISOString() });
          } catch {
            /* ignore presence track failure */
          }
        }
      });

    return () => {
      supabase.removeChannel(incomingChannel);
      supabase.removeChannel(outgoingChannel);
      supabase.removeChannel(presenceChannel);
    };
  }, [userId, hydratePeerLabels, isVisibleAfterClear, markConversationAsRead, upsertMessage]);

  // Fast-path per-conversation Broadcast channel (instant delivery + typing indicator + read receipts)
  useEffect(() => {
    if (!userId || !selectedPeerId) {
      activeLiveChannelRef.current = null;
      setPeerTyping(false);
      return;
    }

    const topic = makeConversationTopic(userId, selectedPeerId);
    const channel = supabase.channel(topic, {
      config: { broadcast: { self: false } },
    });

    channel
      .on('broadcast', { event: 'new_message' }, ({ payload }) => {
        const msg = payload?.message as MessageRow | undefined;
        if (!msg?.id) return;
        if (msg.sender_user_id === userId) return;
        if (!isVisibleAfterClear(userId, msg)) return;

        setPeerTyping(false);
        if (peerTypingTimerRef.current) {
          clearTimeout(peerTypingTimerRef.current);
          peerTypingTimerRef.current = null;
        }

        upsertMessage(msg);
        if (msg.sender_user_id === selectedPeerIdRef.current) {
          void markConversationAsRead(userId, msg.sender_user_id);
          if (!shouldStickToBottomRef.current) {
            setUnseenBelowCount((c) => c + 1);
          }
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('messages:updated'));
        }
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (String(payload?.userId || '') !== selectedPeerId) return;
        const isTyping = Boolean(payload?.typing);
        setPeerTyping(isTyping);
        if (peerTypingTimerRef.current) {
          clearTimeout(peerTypingTimerRef.current);
          peerTypingTimerRef.current = null;
        }
        if (isTyping) {
          peerTypingTimerRef.current = setTimeout(() => {
            setPeerTyping(false);
            peerTypingTimerRef.current = null;
          }, 3000);
        }
      })
      .on('broadcast', { event: 'read_receipt' }, ({ payload }) => {
        const readerId = String(payload?.readerId || '');
        const readAt = String(payload?.readAt || new Date().toISOString());
        if (readerId !== selectedPeerId) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.sender_user_id === userId && m.recipient_user_id === selectedPeerId && !m.read_at
              ? { ...m, read_at: readAt }
              : m
          )
        );
      })
      .subscribe();

    activeLiveChannelRef.current = channel;

    return () => {
      activeLiveChannelRef.current = null;
      setPeerTyping(false);
      if (peerTypingTimerRef.current) {
        clearTimeout(peerTypingTimerRef.current);
        peerTypingTimerRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [userId, selectedPeerId, isVisibleAfterClear, markConversationAsRead, upsertMessage]);

  // Re-sync gently when tab regains focus or network reconnects
  useEffect(() => {
    if (!userId) return;
    const resync = () => {
      if (document.visibilityState === 'visible') {
        void loadMessages(userId);
      }
    };
    window.addEventListener('focus', resync);
    window.addEventListener('online', resync);
    document.addEventListener('visibilitychange', resync);
    return () => {
      window.removeEventListener('focus', resync);
      window.removeEventListener('online', resync);
      document.removeEventListener('visibilitychange', resync);
    };
  }, [userId, loadMessages]);

  const emitTyping = useCallback(
    (isTyping: boolean) => {
      const ch = activeLiveChannelRef.current;
      if (!ch || !userId) return;
      const now = Date.now();
      if (isTyping && now - lastTypingEmitRef.current < 1100) return;
      lastTypingEmitRef.current = now;
      void ch.send({
        type: 'broadcast',
        event: 'typing',
        payload: { userId, typing: isTyping },
      });
    },
    [userId]
  );

  const conversations = useMemo<ConversationPreview[]>(() => {
    if (!userId) return [];
    const map = new Map<string, ConversationPreview>();
    for (const msg of messages) {
      const peerId = msg.sender_user_id === userId ? msg.recipient_user_id : msg.sender_user_id;
      if (!peerId) continue;
      const existing = map.get(peerId);
      const unreadIncrement = msg.recipient_user_id === userId && !msg.read_at ? 1 : 0;
      const inferred =
        peerLabels[peerId] ||
        (msg.sender_user_id === userId && msg.recipient_entity_label) ||
        shortUser(peerId);
      if (!existing) {
        map.set(peerId, {
          peerId,
          label: inferred,
          latestMessage: msg,
          unreadCount: unreadIncrement,
        });
      } else {
        existing.unreadCount += unreadIncrement;
        const currTs = new Date(msg.created_at).getTime();
        const prevTs = new Date(existing.latestMessage.created_at).getTime();
        if (currTs > prevTs) {
          existing.latestMessage = msg;
        }
      }
    }

    if (intent && !map.has(intent.userId)) {
      map.set(intent.userId, {
        peerId: intent.userId,
        label: intent.label,
        latestMessage: {
          id: `intent-${intent.userId}`,
          sender_user_id: userId,
          recipient_user_id: intent.userId,
          body: '',
          created_at: new Date(0).toISOString(),
        },
        unreadCount: 0,
      });
    }

    for (const conv of map.values()) {
      const resolved = peerLabels[conv.peerId];
      if (resolved) conv.label = resolved;
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        new Date(b.latestMessage.created_at).getTime() - new Date(a.latestMessage.created_at).getTime()
    );
  }, [intent, messages, peerLabels, userId]);

  const totalUnreadCount = useMemo(
    () => conversations.reduce((sum, c) => sum + c.unreadCount, 0),
    [conversations]
  );

  const otherUnreadCount = useMemo(
    () =>
      conversations.reduce(
        (sum, c) => (c.peerId === selectedPeerId ? sum : sum + c.unreadCount),
        0
      ),
    [conversations, selectedPeerId]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (inboxFilter === 'unread' && conv.unreadCount === 0) return false;
      if (!q) return true;
      if (conv.label.toLowerCase().includes(q)) return true;
      const bodyText = (conv.latestMessage.body || '').toLowerCase();
      if (bodyText.includes(q)) return true;
      return false;
    });
  }, [conversations, inboxFilter, searchQuery]);

  const activeMenuConversation = useMemo(
    () => conversations.find((conversation) => conversation.peerId === openMenuPeerId) || null,
    [conversations, openMenuPeerId]
  );
  const deleteConfirmConversation = useMemo(
    () => conversations.find((conversation) => conversation.peerId === deleteConfirmPeerId) || null,
    [conversations, deleteConfirmPeerId]
  );
  const blockOptionsConversation = useMemo(
    () => conversations.find((conversation) => conversation.peerId === blockOptionsPeerId) || null,
    [conversations, blockOptionsPeerId]
  );

  useEffect(() => {
    if (!userId) return;
    const view = (searchParams.get('view') || '').toLowerCase();
    if (view === 'inbox') {
      setActiveView('inbox');
      return;
    }

    const convId = searchParams.get('conversation_id')?.trim() || '';
    if (convId && conversations.some((c) => c.peerId === convId)) {
      if (selectedPeerId !== convId) setSelectedPeerId(convId);
      setActiveView('chat');
      return;
    }

    if (intent?.userId) {
      if (selectedPeerId !== intent.userId) setSelectedPeerId(intent.userId);
      setActiveView('chat');
      return;
    }

    const targetId = searchParams.get('targetId')?.trim() || '';
    if (targetId && conversations.some((c) => c.peerId === targetId)) {
      if (selectedPeerId !== targetId) setSelectedPeerId(targetId);
      setActiveView('chat');
    }
  }, [conversations, intent?.userId, selectedPeerId, userId, searchParams]);

  useEffect(() => {
    if (!userId || !selectedPeerId) return;
    void markConversationAsRead(userId, selectedPeerId);
  }, [selectedPeerId, userId, markConversationAsRead]);

  const activeMessages = useMemo(() => {
    if (!userId || !selectedPeerId) return [];
    return messages
      .filter(
        (m) =>
          (m.sender_user_id === userId && m.recipient_user_id === selectedPeerId) ||
          (m.sender_user_id === selectedPeerId && m.recipient_user_id === userId)
      )
      .slice()
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }, [messages, selectedPeerId, userId]);

  const latestOutgoingUnreadMessageId = useMemo(() => {
    if (!userId) return null;
    for (let index = activeMessages.length - 1; index >= 0; index -= 1) {
      const msg = activeMessages[index];
      if (msg.sender_user_id === userId && !msg.read_at && msg._clientStatus !== 'sending') {
        return msg.id;
      }
    }
    return null;
  }, [activeMessages, userId]);

  const visibleMessages = useMemo(() => {
    if (activeMessages.length <= visibleThreadCount) return activeMessages;
    return activeMessages.slice(activeMessages.length - visibleThreadCount);
  }, [activeMessages, visibleThreadCount]);

  const hasOlderMessages = activeMessages.length > visibleThreadCount;

  useEffect(() => {
    setVisibleThreadCount(THREAD_PAGE_SIZE);
    setLoadingOlder(false);
    shouldStickToBottomRef.current = true;
    setShowScrollBottom(false);
    setUnseenBelowCount(0);
  }, [selectedPeerId]);

  useLayoutEffect(() => {
    if (!selectedPeerId) return;
    const changedConversation = previousSelectedPeerRef.current !== selectedPeerId;
    const gotNewMessage = activeMessages.length > previousActiveMessagesCountRef.current;
    if (changedConversation || (gotNewMessage && shouldStickToBottomRef.current)) {
      scheduleScrollThreadToBottom(false);
    }
    previousSelectedPeerRef.current = selectedPeerId;
    previousActiveMessagesCountRef.current = activeMessages.length;
  }, [selectedPeerId, activeMessages.length, scheduleScrollThreadToBottom]);

  // Keep typing bubble in view when near bottom
  useEffect(() => {
    if (peerTyping && shouldStickToBottomRef.current) {
      scheduleScrollThreadToBottom(true);
    }
  }, [peerTyping, scheduleScrollThreadToBottom]);

  const handleThreadScroll = useCallback(() => {
    const node = threadScrollRef.current;
    if (!node || !selectedPeerId) return;

    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    const isNearBottom = distanceFromBottom < 120;
    shouldStickToBottomRef.current = isNearBottom;
    setShowScrollBottom(!isNearBottom);
    if (isNearBottom) setUnseenBelowCount(0);

    if (loadingOlder || !hasOlderMessages) return;
    if (node.scrollTop > 40) return;
    setLoadingOlder(true);
    const previousHeight = node.scrollHeight;
    setVisibleThreadCount((prev) => prev + THREAD_PAGE_SIZE);
    requestAnimationFrame(() => {
      const updatedNode = threadScrollRef.current;
      if (updatedNode) {
        const nextHeight = updatedNode.scrollHeight;
        updatedNode.scrollTop = Math.max(0, nextHeight - previousHeight);
      }
      setLoadingOlder(false);
    });
  }, [hasOlderMessages, loadingOlder, selectedPeerId]);

  const activeConversationLabel = selectedPeerId
    ? peerLabels[selectedPeerId] ||
      conversations.find((c) => c.peerId === selectedPeerId)?.label ||
      shortUser(selectedPeerId)
    : 'Select a conversation';

  const activePeerOnline = selectedPeerId ? onlinePeerIds.has(selectedPeerId) : false;
  const activePeerProfileHref = selectedPeerId ? peerProfileLinks[selectedPeerId] : undefined;

  const activeIntentMeta = useMemo(() => {
    if (!selectedPeerId || !intent || intent.userId !== selectedPeerId) return null;
    return { entityType: intent.entityType, entityId: intent.entityId, entityLabel: intent.label };
  }, [intent, selectedPeerId]);

  const activeItemPreview = useMemo(() => {
    if (!pendingItemPreview) return null;
    if (!selectedPeerId || !intent || intent.userId !== selectedPeerId) return null;
    return pendingItemPreview;
  }, [intent, pendingItemPreview, selectedPeerId]);

  const toInitials = useCallback((label: string) => {
    const clean = label.replace(/^@/, '').trim();
    if (!clean) return '?';
    const parts = clean.split(/[\s_]+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }, []);

  const formatThreadTime = useCallback((value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.getTime() === 0) return '';
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    if (isToday) {
      return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }, []);

  const formatBubbleTime = useCallback((value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }, []);

  const formatMessageDividerTime = useCallback((value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    if (isToday) {
      return `Today · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return `Yesterday · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
    return date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      year: now.getFullYear() === date.getFullYear() ? undefined : 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }, []);

  const formatFileSize = useCallback((size?: number | null) => {
    if (!size || size <= 0) return '';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }, []);

  const formatItemPrice = useCallback((value?: string | null) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.startsWith('$')) return raw;
    if (/^[A-Za-z]{3}\s+/.test(raw)) return raw;
    const numeric = Number(raw.replace(/,/g, ''));
    if (!Number.isNaN(numeric)) return `$${numeric.toLocaleString()}`;
    return `$${raw}`;
  }, []);

  const getMessagePreviewText = useCallback(
    (text: string) => {
      const itemRef = parseItemReference(text);
      if (!itemRef) return text;
      if (itemRef.messageText) return itemRef.messageText;
      return `Item: ${itemRef.reference.title}`;
    },
    [parseItemReference]
  );

  const renderMessageBody = useCallback((text: string) => {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    return parts.map((part, index) => {
      if (/^https?:\/\//.test(part)) {
        return (
          <a
            key={`url-${index}`}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 break-all"
          >
            {part}
          </a>
        );
      }
      return <span key={`txt-${index}`}>{part}</span>;
    });
  }, []);

  useEffect(() => {
    if (!openMenuPeerId) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest?.('[data-conversation-menu]')) {
        setOpenMenuPeerId(null);
        setMenuPosition(null);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenuPeerId(null);
        setMenuPosition(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onEscape);
    };
  }, [openMenuPeerId]);

  const closeLightbox = useCallback(() => {
    if (lightboxCloseTimerRef.current) {
      clearTimeout(lightboxCloseTimerRef.current);
      lightboxCloseTimerRef.current = null;
    }
    setLightboxVisible(false);
    lightboxCloseTimerRef.current = setTimeout(() => {
      setLightboxImageUrl(null);
      lightboxCloseTimerRef.current = null;
    }, 220);
  }, []);

  const openLightbox = useCallback((url: string, alt: string) => {
    if (lightboxCloseTimerRef.current) {
      clearTimeout(lightboxCloseTimerRef.current);
      lightboxCloseTimerRef.current = null;
    }
    setLightboxImageUrl(url);
    setLightboxImageAlt(alt || 'Image');
    requestAnimationFrame(() => setLightboxVisible(true));
  }, []);

  const closeItemPreviewPopup = useCallback(() => {
    if (itemPreviewCloseTimerRef.current) {
      clearTimeout(itemPreviewCloseTimerRef.current);
      itemPreviewCloseTimerRef.current = null;
    }
    setItemPreviewPopupVisible(false);
    itemPreviewCloseTimerRef.current = setTimeout(() => {
      setItemPreviewPopup(null);
      itemPreviewCloseTimerRef.current = null;
    }, 220);
  }, []);

  const openItemPreviewPopup = useCallback((context: ItemPreviewContext) => {
    if (itemPreviewCloseTimerRef.current) {
      clearTimeout(itemPreviewCloseTimerRef.current);
      itemPreviewCloseTimerRef.current = null;
    }
    setItemPreviewPopup(context);
    requestAnimationFrame(() => setItemPreviewPopupVisible(true));
  }, []);

  const closeItemPreviewActionModal = useCallback(() => {
    if (itemPreviewActionCloseTimerRef.current) {
      clearTimeout(itemPreviewActionCloseTimerRef.current);
      itemPreviewActionCloseTimerRef.current = null;
    }
    setItemPreviewActionVisible(false);
    itemPreviewActionCloseTimerRef.current = setTimeout(() => {
      setItemPreviewActionContext(null);
      itemPreviewActionCloseTimerRef.current = null;
    }, 200);
  }, []);

  const openItemPreviewActionModal = useCallback((context: ItemPreviewContext) => {
    if (itemPreviewActionCloseTimerRef.current) {
      clearTimeout(itemPreviewActionCloseTimerRef.current);
      itemPreviewActionCloseTimerRef.current = null;
    }
    setItemPreviewActionContext(context);
    requestAnimationFrame(() => setItemPreviewActionVisible(true));
  }, []);

  const openItemPage = useCallback(
    (url: string) => {
      const target = (url || '').trim();
      if (!target) return;
      if (/^https?:\/\//i.test(target)) {
        window.open(target, '_blank', 'noopener,noreferrer');
        return;
      }
      router.push(target);
    },
    [router]
  );

  const handleItemPreviewAction = useCallback(
    (action: 'preview' | 'page') => {
      if (!itemPreviewActionContext) return;
      const context = itemPreviewActionContext;
      closeItemPreviewActionModal();
      if (action === 'preview') {
        setTimeout(() => openItemPreviewPopup(context), 40);
        return;
      }
      openItemPage(context.url);
    },
    [closeItemPreviewActionModal, itemPreviewActionContext, openItemPage, openItemPreviewPopup]
  );

  useEffect(() => {
    if (!lightboxImageUrl) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeLightbox();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [closeLightbox, lightboxImageUrl]);

  useEffect(() => {
    if (!itemPreviewPopup) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeItemPreviewPopup();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [closeItemPreviewPopup, itemPreviewPopup]);

  useEffect(() => {
    if (!itemPreviewActionContext) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeItemPreviewActionModal();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [closeItemPreviewActionModal, itemPreviewActionContext]);

  useEffect(() => {
    return () => {
      if (lightboxCloseTimerRef.current) clearTimeout(lightboxCloseTimerRef.current);
      if (itemPreviewCloseTimerRef.current) clearTimeout(itemPreviewCloseTimerRef.current);
      if (itemPreviewActionCloseTimerRef.current) clearTimeout(itemPreviewActionCloseTimerRef.current);
    };
  }, []);

  const getAuthHeader = useCallback(async (): Promise<Record<string, string>> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const headers: Record<string, string> = {};
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    return headers;
  }, []);

  const handleViewProfile = useCallback(
    (peerId: string) => {
      const href = peerProfileLinks[peerId];
      if (href) router.push(href);
      setOpenMenuPeerId(null);
      setMenuPosition(null);
    },
    [peerProfileLinks, router]
  );

  const handleDeleteChat = useCallback(
    async (peerId: string) => {
      if (!userId) return;
      setActionPeerId(peerId);
      const nowIso = new Date().toISOString();
      const { error: clearError } = await supabase
        .from('message_conversation_clears')
        .upsert(
          { user_id: userId, peer_id: peerId, cleared_at: nowIso, updated_at: nowIso },
          { onConflict: 'user_id,peer_id' }
        );
      if (clearError) {
        setError(clearError.message || 'Failed to delete chat');
      } else {
        setError(null);
        clearMapRef.current.set(peerId, new Date(nowIso).getTime());
        setMessages((prev) =>
          prev.filter((m) => {
            const p = m.sender_user_id === userId ? m.recipient_user_id : m.sender_user_id;
            return p !== peerId;
          })
        );
        if (selectedPeerId === peerId) {
          setSelectedPeerId(null);
          setActiveView('inbox');
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('messages:updated'));
        }
      }
      setActionPeerId(null);
      setOpenMenuPeerId(null);
      setMenuPosition(null);
    },
    [selectedPeerId, userId]
  );

  const handleBlockProfileUser = useCallback(
    async (peerId: string) => {
      setActionPeerId(peerId);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(await getAuthHeader()),
      };
      const res = await fetch('/api/user/blocks', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ blockedUserId: peerId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || 'Failed to block user');
      } else {
        setError(null);
      }
      setActionPeerId(null);
      setOpenMenuPeerId(null);
      setMenuPosition(null);
      setBlockOptionsPeerId(null);
    },
    [getAuthHeader]
  );

  const handleBlockMessagingOnly = useCallback(
    async (peerId: string) => {
      if (!userId) return;
      setActionPeerId(peerId);
      const { error: insertError } = await supabase
        .from('message_blocks')
        .insert({ blocker_id: userId, blocked_id: peerId });
      if (insertError) {
        if ((insertError as { code?: string })?.code === '23505') {
          setError('This user is already blocked from messaging you.');
        } else {
          setError(insertError.message || 'Failed to block user from messaging');
        }
      } else {
        setError(null);
      }
      setActionPeerId(null);
      setOpenMenuPeerId(null);
      setMenuPosition(null);
      setBlockOptionsPeerId(null);
    },
    [userId]
  );

  const handleReportChat = useCallback(
    async (peerId: string, label: string) => {
      if (!userId) return;
      if (
        !(await confirmDialog({
          title: 'Report chat?',
          message: `Report chat with ${label}?`,
          tone: 'warning',
          confirmLabel: 'Report',
        }))
      )
        return;
      setActionPeerId(peerId);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(await getAuthHeader()),
      };
      const entityId = [userId, peerId].sort().join(':');
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entity_type: 'chat',
          entity_id: entityId,
          entity_title: `Chat with ${label}`,
          reason: 'Other',
          details: `Reported from inbox actions menu. Peer user id: ${peerId}`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || 'Failed to report chat');
      } else {
        setError(null);
      }
      setActionPeerId(null);
      setOpenMenuPeerId(null);
      setMenuPosition(null);
    },
    [getAuthHeader, userId]
  );

  const dispatchMessageSend = useCallback(
    async (
      localId: string,
      recipientPeerId: string,
      payload: {
        text: string;
        attachment: File | null;
        itemPreview: ItemPreviewContext | null;
        intentMeta: {
          entityType: 'user' | 'business' | 'organization';
          entityId: string | null;
          entityLabel: string;
        } | null;
      }
    ) => {
      if (!userId) return;
      const { text, attachment, itemPreview, intentMeta } = payload;

      let attachmentUrl: string | null = null;
      let attachmentName: string | null = null;
      let attachmentMime: string | null = null;
      let attachmentSize: number | null = null;

      try {
        if (attachment) {
          const cleanName = attachment.name.replace(/[^\w.\-]+/g, '_');
          const filePath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${cleanName}`;
          const { data: uploadData, error: uploadError } = await supabase.storage
            .from('message-attachments')
            .upload(filePath, attachment, {
              upsert: false,
              contentType: attachment.type || undefined,
            });
          if (uploadError || !uploadData?.path) {
            throw new Error(uploadError?.message || 'Failed to upload attachment');
          }
          const { data: publicData } = supabase.storage
            .from('message-attachments')
            .getPublicUrl(uploadData.path);
          attachmentUrl = publicData?.publicUrl || null;
          attachmentName = attachment.name;
          attachmentMime = attachment.type || null;
          attachmentSize = attachment.size || null;
        }

        const messagePreviewForPush =
          text.length > 0
            ? text.length > 200
              ? `${text.slice(0, 200)}…`
              : text
            : attachment || attachmentUrl
              ? 'Sent an attachment'
              : '';

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(await getAuthHeader()),
        };

        const bodyForApi = itemPreview ? encodeBodyWithItemReference(itemPreview, text) : text;

        const res = await fetch('/api/messages/send-direct', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            recipient_user_id: recipientPeerId,
            body: bodyForApi,
            attachment_url: attachmentUrl,
            attachment_name: attachmentName,
            attachment_mime: attachmentMime,
            attachment_size: attachmentSize,
            recipient_entity_type: intentMeta?.entityType || null,
            recipient_entity_id: intentMeta?.entityId || null,
            recipient_entity_label: intentMeta?.entityLabel || null,
            message_preview: messagePreviewForPush,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(typeof data?.error === 'string' ? data.error : 'Failed to send message');
        }

        const savedMessage = data?.message as MessageRow | undefined;
        if (savedMessage?.id) {
          upsertMessage(savedMessage, localId);
          // Instant peer broadcast (faster than DB replication)
          const liveCh = activeLiveChannelRef.current;
          if (liveCh && selectedPeerIdRef.current === recipientPeerId) {
            void liveCh.send({
              type: 'broadcast',
              event: 'new_message',
              payload: { message: savedMessage },
            });
          }
        } else {
          // Fallback if server did not return the message object
          const rows = await loadMessages(userId);
          runMessagesLoaded(userId, rows);
        }

        setError(null);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('notifications:updated'));
          window.dispatchEvent(new CustomEvent('messages:updated'));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to send message';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === localId ? { ...m, _clientStatus: 'failed', _clientError: message } : m
          )
        );
        setError(message);
      }
    },
    [encodeBodyWithItemReference, getAuthHeader, loadMessages, runMessagesLoaded, upsertMessage, userId]
  );

  const handleSend = useCallback(() => {
    if (!userId || !selectedPeerId) return;
    const trimmed = draft.trim();
    const attachmentToSend = selectedAttachment;
    const itemPreviewToSend = activeItemPreview;
    const intentMetaToSend = activeIntentMeta;

    if (!trimmed && !attachmentToSend && !itemPreviewToSend) return;
    if (selectedPeerId === userId) {
      setError('You cannot send messages to yourself.');
      return;
    }

    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let previewUrl: string | null = null;
    if (attachmentToSend && String(attachmentToSend.type || '').startsWith('image/')) {
      previewUrl = URL.createObjectURL(attachmentToSend);
      localObjectUrlsRef.current.add(previewUrl);
    }

    const optimisticBody = itemPreviewToSend
      ? encodeBodyWithItemReference(itemPreviewToSend, trimmed)
      : trimmed;

    const optimisticRow: MessageRow = {
      id: localId,
      sender_user_id: userId,
      recipient_user_id: selectedPeerId,
      body: optimisticBody,
      attachment_url: previewUrl,
      attachment_name: attachmentToSend?.name || null,
      attachment_mime: attachmentToSend?.type || null,
      attachment_size: attachmentToSend?.size || null,
      created_at: new Date().toISOString(),
      read_at: null,
      recipient_entity_type: intentMetaToSend?.entityType || null,
      recipient_entity_id: intentMetaToSend?.entityId || null,
      recipient_entity_label: intentMetaToSend?.entityLabel || null,
      _clientStatus: 'sending',
      _retryPayload: {
        text: trimmed,
        attachment: attachmentToSend,
        itemPreview: itemPreviewToSend,
        intentMeta: intentMetaToSend,
      },
    };

    // Clear composer IMMEDIATELY for zero-latency feel
    setDraft('');
    setSelectedAttachment(null);
    if (itemPreviewToSend) setPendingItemPreview(null);
    setError(null);
    emitTyping(false);

    setMessages((prev) => [optimisticRow, ...prev]);
    scheduleScrollThreadToBottom(false);

    void dispatchMessageSend(localId, selectedPeerId, {
      text: trimmed,
      attachment: attachmentToSend,
      itemPreview: itemPreviewToSend,
      intentMeta: intentMetaToSend,
    });
  }, [
    activeIntentMeta,
    activeItemPreview,
    dispatchMessageSend,
    draft,
    emitTyping,
    encodeBodyWithItemReference,
    scheduleScrollThreadToBottom,
    selectedAttachment,
    selectedPeerId,
    userId,
  ]);

  const handleRetryMessage = useCallback(
    (msg: MessageRow) => {
      if (!msg._retryPayload) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id ? { ...m, _clientStatus: 'sending', _clientError: undefined } : m
        )
      );
      setError(null);
      void dispatchMessageSend(msg.id, msg.recipient_user_id, msg._retryPayload);
    },
    [dispatchMessageSend]
  );

  const handleDiscardFailedMessage = useCallback((localId: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== localId));
  }, []);

  const handleComposerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const canSend =
    Boolean(selectedPeerId) &&
    (Boolean(draft.trim()) || Boolean(selectedAttachment) || Boolean(activeItemPreview));

  if (loading) {
    return (
      <div className="box-border h-[calc(100dvh-8.25rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] min-h-[22rem] w-full overflow-hidden px-0 py-0 sm:px-4 sm:py-3 md:px-6 md:py-4">
        <div className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden bg-white sm:rounded-3xl sm:border sm:border-slate-200/80 sm:shadow-[0_20px_60px_-24px_rgba(15,23,42,0.18)] lg:max-w-3xl">
          <div className="border-b border-slate-200/70 px-4 pb-4 pt-4 sm:px-6">
            <div className="flex items-center justify-between">
              <div className="skeleton h-7 w-32 rounded-lg" />
              <div className="skeleton h-6 w-16 rounded-full" />
            </div>
            <div className="skeleton mt-3.5 h-10 w-full rounded-full" />
            <div className="mt-3 flex gap-2">
              <div className="skeleton h-7 w-16 rounded-full" />
              <div className="skeleton h-7 w-20 rounded-full" />
            </div>
          </div>
          <div className="flex-1 space-y-2 overflow-hidden p-3 sm:p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3.5 rounded-2xl border border-slate-100 p-3">
                <div className="skeleton h-12 w-12 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <div className="skeleton h-3.5 w-32 rounded" />
                    <div className="skeleton h-3 w-12 rounded" />
                  </div>
                  <div className="skeleton h-3 w-3/4 rounded" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="box-border h-[calc(100dvh-8.25rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] min-h-[22rem] w-full overflow-hidden px-0 py-0 sm:px-4 sm:py-3 md:px-6 md:py-4">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden bg-white sm:rounded-3xl sm:border sm:border-slate-200/80 sm:shadow-[0_20px_60px_-24px_rgba(15,23,42,0.18)] lg:max-w-3xl">
        {activeView === 'inbox' ? (
          /* ── Full-Width Inbox Hub (no side panel) ── */
          <section className="flex min-h-0 flex-1 flex-col bg-white">
            <header className="shrink-0 border-b border-slate-200/70 bg-white/95 px-4 pb-3.5 pt-4 backdrop-blur sm:px-6">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-sm shadow-rose-500/20">
                    <MessageSquare className="h-4 w-4" />
                  </div>
                  <h1 className="text-xl font-bold tracking-tight text-slate-900">
                    {t(effectiveLang, 'Messages')}
                  </h1>
                  {totalUnreadCount > 0 && (
                    <span className="inline-flex min-w-[1.4rem] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white shadow-sm">
                      {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                    </span>
                  )}
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    liveStatus === 'live'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                  title={liveStatus === 'live' ? 'Real-time updates active' : 'Reconnecting to live updates'}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      liveStatus === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  {liveStatus === 'live' ? 'Live' : 'Syncing'}
                </span>
              </div>

              {/* Search + Filters */}
              <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search conversations..."
                    className="h-10 w-full rounded-full border border-slate-200/90 bg-slate-50 pl-10 pr-9 text-sm text-slate-800 placeholder:text-slate-400 outline-none transition focus:border-rose-300 focus:bg-white focus:ring-2 focus:ring-rose-100"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                      aria-label="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInboxFilter('all')}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      inboxFilter === 'all'
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                    }`}
                  >
                    All ({conversations.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInboxFilter('unread')}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      inboxFilter === 'unread'
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                    }`}
                  >
                    Unread ({totalUnreadCount})
                  </button>
                </div>
              </div>
            </header>

            {/* Conversation List */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain bg-slate-50/40 p-2.5 sm:p-4">
              {filteredConversations.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-white text-slate-400 shadow-sm ring-1 ring-slate-200/70">
                    <MessageSquare className="h-6 w-6" />
                  </div>
                  <p className="mt-4 text-base font-bold text-slate-800">
                    {conversations.length === 0
                      ? 'No messages yet'
                      : inboxFilter === 'unread'
                        ? 'All caught up!'
                        : 'No matching chats'}
                  </p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                    {conversations.length === 0
                      ? 'Start a conversation from any profile or marketplace listing.'
                      : 'Try clearing your filter or search.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredConversations.map((conversation) => {
                    const isOnline = onlinePeerIds.has(conversation.peerId);
                    const latest = conversation.latestMessage;
                    const lastFromMe = latest.sender_user_id === userId;
                    const preview =
                      getMessagePreviewText(latest.body || '') ||
                      latest.attachment_name ||
                      (latest.attachment_url ? 'Sent an attachment' : 'Start a conversation');
                    const hasUnread = conversation.unreadCount > 0;
                    return (
                      <div
                        key={conversation.peerId}
                        className={`group relative flex w-full items-center gap-1 rounded-2xl border px-2 py-2 transition sm:px-3 ${
                          hasUnread
                            ? 'border-rose-200/80 bg-white shadow-sm ring-1 ring-rose-100/70'
                            : 'border-slate-200/70 bg-white hover:border-slate-300/90 hover:shadow-sm'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPeerId(conversation.peerId);
                            setActiveView('chat');
                            setOpenMenuPeerId(null);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3.5 rounded-xl px-1 py-0.5 text-left"
                        >
                          <div className="relative h-12 w-12 shrink-0 sm:h-13 sm:w-13">
                            <div className="h-12 w-12 overflow-hidden rounded-full bg-gradient-to-br from-rose-100 to-indigo-100 ring-1 ring-black/5 sm:h-13 sm:w-13">
                              {peerAvatarUrls[conversation.peerId] ? (
                                <img
                                  src={peerAvatarUrls[conversation.peerId]}
                                  alt={conversation.label}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-xs font-bold text-slate-700 sm:text-sm">
                                  {toInitials(conversation.label)}
                                </div>
                              )}
                            </div>
                            {isOnline && (
                              <span
                                className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500"
                                title="Online now"
                              />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p
                                className={`truncate text-sm sm:text-[15px] ${
                                  hasUnread
                                    ? 'font-bold text-slate-900'
                                    : 'font-semibold text-slate-800'
                                }`}
                              >
                                {conversation.label}
                              </p>
                              <p
                                className={`shrink-0 text-[11px] sm:text-xs ${
                                  hasUnread
                                    ? 'font-semibold text-rose-600'
                                    : 'text-slate-400'
                                }`}
                              >
                                {formatThreadTime(latest.created_at)}
                              </p>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <p
                                className={`flex min-w-0 items-center gap-1 truncate text-xs sm:text-[13px] ${
                                  hasUnread
                                    ? 'font-semibold text-slate-800'
                                    : 'text-slate-500'
                                }`}
                              >
                                {lastFromMe && latest.id !== `intent-${conversation.peerId}` && (
                                  latest._clientStatus === 'sending' ? (
                                    <Clock className="h-3 w-3 shrink-0 text-slate-400" />
                                  ) : latest._clientStatus === 'failed' ? (
                                    <AlertCircle className="h-3 w-3 shrink-0 text-red-500" />
                                  ) : latest.read_at ? (
                                    <CheckCheck className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                                  ) : (
                                    <Check className="h-3 w-3 shrink-0 text-slate-400" />
                                  )
                                )}
                                <span className="truncate">{preview}</span>
                              </p>
                              {hasUnread && (
                                <span className="inline-flex min-w-[1.3rem] shrink-0 items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                  {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        <div className="relative shrink-0" data-conversation-menu>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect();
                              const menuWidth = 184;
                              const top = rect.bottom + 6;
                              const left = Math.max(
                                8,
                                Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
                              );
                              if (openMenuPeerId === conversation.peerId) {
                                setOpenMenuPeerId(null);
                                setMenuPosition(null);
                              } else {
                                setOpenMenuPeerId(conversation.peerId);
                                setMenuPosition({ top, left });
                              }
                            }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                            aria-label="Conversation actions"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : (
          /* ── Focused Full-Width Chat View (no side panel) ── */
          <section className="relative flex min-h-0 flex-1 flex-col bg-slate-50/70">
            {/* Chat Header */}
            <header className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-2.5 border-b border-slate-200/80 bg-white/95 px-3 py-2.5 backdrop-blur sm:gap-3 sm:px-5 sm:py-3">
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('inbox');
                    setOpenMenuPeerId(null);
                    setMenuPosition(null);
                  }}
                  className="relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 active:scale-95 sm:px-3"
                  aria-label="Back to inbox"
                >
                  <ArrowLeft className="h-4 w-4" strokeWidth={2.4} />
                  <span className="hidden sm:inline">Inbox</span>
                  {otherUnreadCount > 0 && (
                    <span className="inline-flex min-w-[1.15rem] items-center justify-center rounded-full bg-rose-600 px-1 py-0.5 text-[10px] font-bold leading-none text-white">
                      {otherUnreadCount > 99 ? '99+' : otherUnreadCount}
                    </span>
                  )}
                </button>
                {selectedPeerId && (
                  <button
                    type="button"
                    onClick={() => {
                      if (activePeerProfileHref) router.push(activePeerProfileHref);
                    }}
                    className={`flex min-w-0 items-center gap-2.5 text-left sm:gap-3 ${
                      activePeerProfileHref ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
                    }`}
                  >
                    <div className="relative h-9 w-9 shrink-0 sm:h-10 sm:w-10">
                      <div className="h-9 w-9 overflow-hidden rounded-full bg-gradient-to-br from-rose-100 to-indigo-100 ring-1 ring-black/5 sm:h-10 sm:w-10">
                        {peerAvatarUrls[selectedPeerId] ? (
                          <img
                            src={peerAvatarUrls[selectedPeerId]}
                            alt={activeConversationLabel}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs font-bold text-slate-700">
                            {toInitials(activeConversationLabel)}
                          </div>
                        )}
                      </div>
                      {activePeerOnline && (
                        <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">
                        {activeConversationLabel}
                      </p>
                      <p className="truncate text-[11px] font-medium text-slate-500">
                        {peerTyping ? (
                          <span className="font-semibold text-rose-600">typing...</span>
                        ) : activePeerOnline ? (
                          <span className="text-emerald-600">Active now</span>
                        ) : activeIntentMeta ? (
                          activeIntentMeta.entityType === 'business'
                            ? 'Business'
                            : activeIntentMeta.entityType === 'organization'
                              ? 'Organization'
                              : 'Direct message'
                        ) : (
                          'Direct message'
                        )}
                      </p>
                    </div>
                  </button>
                )}
              </div>

              {selectedPeerId && (
                <div className="flex shrink-0 items-center gap-1" data-conversation-menu>
                  <span
                    className={`hidden h-2 w-2 rounded-full sm:inline-block ${
                      liveStatus === 'live' ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                    title={liveStatus === 'live' ? 'Live updates active' : 'Syncing'}
                  />
                  {activePeerProfileHref && (
                    <button
                      type="button"
                      onClick={() => router.push(activePeerProfileHref)}
                      className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:inline-flex"
                    >
                      <User className="h-3.5 w-3.5" />
                      Profile
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect();
                      const menuWidth = 184;
                      const top = rect.bottom + 6;
                      const left = Math.max(
                        8,
                        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
                      );
                      if (openMenuPeerId === selectedPeerId) {
                        setOpenMenuPeerId(null);
                        setMenuPosition(null);
                      } else {
                        setOpenMenuPeerId(selectedPeerId);
                        setMenuPosition({ top, left });
                      }
                    }}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                    aria-label="Conversation options"
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </button>
                </div>
              )}
            </header>

            {/* Message Thread */}
            <div
              ref={threadScrollRef}
              onScroll={handleThreadScroll}
              className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain bg-gradient-to-b from-slate-50/80 via-white/40 to-slate-50 px-3 py-4 touch-pan-y sm:px-5"
              style={{
                scrollPaddingBottom: '12px',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {selectedPeerId && hasOlderMessages && (
                <div className="mb-3 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      if (loadingOlder) return;
                      const node = threadScrollRef.current;
                      const prevHeight = node?.scrollHeight || 0;
                      setVisibleThreadCount((prev) => prev + THREAD_PAGE_SIZE);
                      requestAnimationFrame(() => {
                        if (node) node.scrollTop = Math.max(0, node.scrollHeight - prevHeight);
                      });
                    }}
                    className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-700"
                  >
                    {loadingOlder ? 'Loading older messages...' : 'Load older messages'}
                  </button>
                </div>
              )}

              {!selectedPeerId ? (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-rose-100 to-indigo-100 text-rose-600 shadow-sm">
                    <MessageSquare className="h-7 w-7" />
                  </div>
                  <h2 className="mt-4 text-base font-bold text-slate-900">Your Hanar Inbox</h2>
                  <button
                    type="button"
                    onClick={() => setActiveView('inbox')}
                    className="mt-3 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    Open conversations
                  </button>
                </div>
              ) : activeMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-slate-400 shadow-sm ring-1 ring-slate-200/70">
                    <Send className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-700">
                    Say hello to {activeConversationLabel}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Messages appear live in real time.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {visibleMessages.map((msg, index) => {
                    const mine = msg.sender_user_id === userId;
                    const itemReference = parseItemReference(msg.body || '');
                    const messageBodyText = itemReference ? itemReference.messageText : msg.body;
                    const isSending = msg._clientStatus === 'sending';
                    const isFailed = msg._clientStatus === 'failed';
                    const messageStatus = mine
                      ? isFailed
                        ? 'failed'
                        : isSending
                          ? 'sending'
                          : msg.read_at
                            ? 'read'
                            : msg.id === latestOutgoingUnreadMessageId
                              ? 'sent'
                              : 'delivered'
                      : null;

                    const prev = index > 0 ? visibleMessages[index - 1] : null;
                    const next = index < visibleMessages.length - 1 ? visibleMessages[index + 1] : null;
                    const prevDate = prev ? new Date(prev.created_at) : null;
                    const currDate = new Date(msg.created_at);
                    const nextDate = next ? new Date(next.created_at) : null;

                    const crossedDay =
                      !!prevDate && prevDate.toDateString() !== currDate.toDateString();
                    const longGap =
                      !!prevDate && currDate.getTime() - prevDate.getTime() >= 30 * 60 * 1000;
                    const showDivider = index === 0 || crossedDay || longGap;

                    const groupedWithPrev =
                      !showDivider &&
                      !!prev &&
                      prev.sender_user_id === msg.sender_user_id &&
                      currDate.getTime() - (prevDate?.getTime() || 0) < 5 * 60 * 1000;
                    const groupedWithNext =
                      !!next &&
                      next.sender_user_id === msg.sender_user_id &&
                      (nextDate?.getTime() || 0) - currDate.getTime() < 5 * 60 * 1000 &&
                      nextDate?.toDateString() === currDate.toDateString();

                    const bubbleRadius = mine
                      ? `${groupedWithPrev ? 'rounded-tr-md' : 'rounded-tr-2xl'} ${
                          groupedWithNext ? 'rounded-br-md' : 'rounded-br-sm'
                        } rounded-l-2xl`
                      : `${groupedWithPrev ? 'rounded-tl-md' : 'rounded-tl-2xl'} ${
                          groupedWithNext ? 'rounded-bl-md' : 'rounded-bl-sm'
                        } rounded-r-2xl`;

                    return (
                      <div key={msg.id} className={groupedWithPrev ? 'mt-0.5' : 'mt-2.5'}>
                        {showDivider && (
                          <div className="my-3 flex justify-center">
                            <span className="rounded-full bg-slate-200/70 px-3 py-0.5 text-[11px] font-medium text-slate-500">
                              {formatMessageDividerTime(msg.created_at)}
                            </span>
                          </div>
                        )}
                        <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`${
                              itemReference
                                ? 'w-[min(18rem,78vw)] sm:w-[19rem] max-w-[85%]'
                                : 'max-w-[85%] sm:max-w-[75%] md:max-w-[68%]'
                            } px-3 py-2.5 text-sm shadow-sm transition-opacity ${bubbleRadius} ${
                              mine
                                ? isFailed
                                  ? 'bg-red-500 text-white'
                                  : 'bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-rose-500/15'
                                : 'bg-white text-slate-800 ring-1 ring-slate-200/80'
                            } ${isSending ? 'opacity-80' : 'opacity-100'}`}
                          >
                            {itemReference && (
                              <button
                                type="button"
                                onClick={() => openItemPreviewActionModal(itemReference.reference)}
                                className={`mb-2 block w-full overflow-hidden rounded-2xl border text-left transition active:scale-[0.99] ${
                                  mine
                                    ? 'border-white/25 bg-white text-slate-900 shadow-sm hover:brightness-[0.98]'
                                    : 'border-slate-200/90 bg-slate-50/90 text-slate-900 hover:bg-slate-100'
                                }`}
                              >
                                <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                                  {itemReference.reference.imageUrl ? (
                                    <img
                                      src={itemReference.reference.imageUrl}
                                      alt={itemReference.reference.title}
                                      className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                                      <ImageIcon className="h-6 w-6" />
                                    </div>
                                  )}
                                  {itemReference.reference.price ? (
                                    <span className="absolute bottom-2 left-2 rounded-full bg-slate-900/85 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur-sm">
                                      {formatItemPrice(itemReference.reference.price)}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex items-center justify-between gap-2 px-3 py-2">
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-500">
                                      Marketplace listing
                                    </p>
                                    <p className="truncate text-xs font-bold text-slate-900">
                                      {itemReference.reference.title}
                                    </p>
                                  </div>
                                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                </div>
                              </button>
                            )}

                            {!!messageBodyText && (
                              <p className="whitespace-pre-wrap break-words leading-relaxed">
                                {renderMessageBody(messageBodyText)}
                              </p>
                            )}

                            {msg.attachment_url && (
                              <div className={messageBodyText ? 'mt-2' : ''}>
                                {String(msg.attachment_mime || '').startsWith('image/') ? (
                                  <div className="overflow-hidden rounded-xl border border-black/10 bg-black/5">
                                    <img
                                      src={msg.attachment_url}
                                      alt={msg.attachment_name || 'Image attachment'}
                                      className="block max-h-72 w-full max-w-[18rem] cursor-pointer object-cover touch-pan-y"
                                      onClick={() => {
                                        if (!msg.attachment_url) return;
                                        openLightbox(
                                          msg.attachment_url,
                                          msg.attachment_name || 'Image attachment'
                                        );
                                      }}
                                      onLoad={() => {
                                        if (shouldStickToBottomRef.current) {
                                          scheduleScrollThreadToBottom(false);
                                        }
                                      }}
                                    />
                                  </div>
                                ) : (
                                  <a
                                    href={msg.attachment_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                                      mine
                                        ? 'border-white/30 bg-white/15 text-white hover:bg-white/25'
                                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold">
                                        {msg.attachment_name || 'Attachment'}
                                      </p>
                                      {msg.attachment_size ? (
                                        <p className="opacity-75">
                                          {formatFileSize(msg.attachment_size)}
                                        </p>
                                      ) : null}
                                    </div>
                                  </a>
                                )}
                              </div>
                            )}

                            {!groupedWithNext && (
                              <div
                                className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                                  mine ? 'text-white/80' : 'text-slate-400'
                                }`}
                              >
                                <span>{formatBubbleTime(msg.created_at)}</span>
                                {messageStatus === 'sending' && <Clock className="h-3 w-3" />}
                                {messageStatus === 'failed' && (
                                  <AlertCircle className="h-3 w-3 text-white" />
                                )}
                                {messageStatus === 'sent' && (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                                )}
                                {messageStatus === 'delivered' && (
                                  <CheckCheck className="h-3.5 w-3.5" strokeWidth={2.4} />
                                )}
                                {messageStatus === 'read' && (
                                  <CheckCheck
                                    className="h-3.5 w-3.5 text-sky-200"
                                    strokeWidth={2.4}
                                  />
                                )}
                              </div>
                            )}
                          </div>

                          {isFailed && (
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-red-600">
                              <span>{msg._clientError || 'Failed to send'}</span>
                              <button
                                type="button"
                                onClick={() => handleRetryMessage(msg)}
                                className="inline-flex items-center gap-1 font-semibold underline hover:text-red-700"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Retry
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDiscardFailedMessage(msg.id)}
                                className="font-medium text-slate-500 hover:text-slate-700"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {/* Live Typing Indicator Bubble */}
                  {peerTyping && (
                    <div className="mt-2.5 flex justify-start">
                      <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-sm bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200/70">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.25s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.12s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Scroll-to-bottom floating pill */}
            {showScrollBottom && selectedPeerId && (
              <button
                type="button"
                onClick={() => scrollThreadToBottom(true)}
                className="absolute bottom-24 right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-lg transition hover:bg-slate-50 active:scale-95 sm:right-5"
                aria-label="Scroll to latest messages"
              >
                <ArrowDown className="h-3.5 w-3.5" />
                {unseenBelowCount > 0 ? `${unseenBelowCount} new` : 'Latest'}
              </button>
            )}

            {/* Composer */}
            <div className="shrink-0 border-t border-slate-200/80 bg-white px-3 py-2.5 sm:px-4 sm:py-3">
              {error && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-1.5 text-xs text-red-700">
                  <span className="truncate">{error}</span>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="shrink-0 rounded-full p-0.5 hover:bg-red-100"
                    aria-label="Dismiss error"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {activeItemPreview && (
                <div className="relative mb-2.5">
                  <button
                    type="button"
                    onClick={() => openItemPreviewActionModal(activeItemPreview)}
                    className="flex w-full items-center gap-3 overflow-hidden rounded-2xl border border-rose-200/70 bg-gradient-to-r from-rose-50/70 via-white to-slate-50/70 p-2 pr-10 text-left shadow-sm transition hover:border-rose-300"
                  >
                    <div className="relative aspect-[4/3] w-16 shrink-0 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200/80 sm:w-20">
                      {activeItemPreview.imageUrl ? (
                        <img
                          src={activeItemPreview.imageUrl}
                          alt={activeItemPreview.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-400">
                          <ImageIcon className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-500">
                        Sending about this listing
                      </p>
                      <p className="truncate text-sm font-bold text-slate-900">
                        {activeItemPreview.title}
                      </p>
                      {activeItemPreview.price ? (
                        <p className="mt-0.5 text-xs font-bold text-emerald-700">
                          {formatItemPrice(activeItemPreview.price)}
                        </p>
                      ) : null}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingItemPreview(null)}
                    className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                    aria-label="Remove item from message"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {selectedAttachment && (
                <div className="mb-2 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
                  {selectedAttachmentPreviewUrl ? (
                    <img
                      src={selectedAttachmentPreviewUrl}
                      alt="Selected image preview"
                      className="h-12 w-12 shrink-0 rounded-xl object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-slate-500 ring-1 ring-slate-200">
                      <Paperclip className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{selectedAttachment.name}</p>
                    {selectedAttachment.size ? (
                      <p className="text-slate-500">{formatFileSize(selectedAttachment.size)}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedAttachment(null)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
                    aria-label="Remove attachment"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="flex items-end gap-2">
                <input
                  ref={attachmentInputRef}
                  type="file"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0] || null;
                    setSelectedAttachment(file);
                    event.currentTarget.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => attachmentInputRef.current?.click()}
                  disabled={!selectedPeerId}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Attach photo or file"
                  title="Attach photo or file"
                >
                  <ImageIcon className="h-5 w-5" />
                </button>

                <div className="flex min-h-[2.5rem] flex-1 items-end rounded-3xl border border-slate-200 bg-slate-50 px-4 py-1.5 transition focus-within:border-rose-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-rose-100">
                  <textarea
                    ref={composerRef}
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      emitTyping(event.target.value.trim().length > 0);
                    }}
                    onKeyDown={handleComposerKeyDown}
                    onBlur={() => emitTyping(false)}
                    rows={1}
                    placeholder={
                      selectedPeerId ? 'Write a message...' : 'Select a conversation first'
                    }
                    disabled={!selectedPeerId}
                    className="max-h-[132px] w-full resize-none bg-transparent py-1 text-sm leading-snug text-slate-900 placeholder:text-slate-400 outline-none disabled:cursor-not-allowed"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!canSend}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-md shadow-rose-500/25 transition hover:brightness-105 active:scale-95 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:bg-none disabled:text-slate-400 disabled:shadow-none"
                  aria-label="Send message"
                >
                  <Send className="h-4 w-4 translate-x-[1px]" strokeWidth={2.4} />
                </button>
              </div>
              <p className="mt-1 hidden text-[10px] text-slate-400 sm:block sm:pl-12">
                Press Enter to send · Shift + Enter for a new line
              </p>
            </div>
          </section>
        )}
      </div>

      {/* Conversation Context Menu */}
      {openMenuPeerId && activeMenuConversation && menuPosition && (
        <div
          data-conversation-menu
          className="fixed z-[120] min-w-[11.5rem] overflow-hidden rounded-2xl border border-slate-200 bg-white p-1 shadow-2xl"
          style={{ top: `${menuPosition.top}px`, left: `${menuPosition.left}px` }}
        >
          <button
            type="button"
            onClick={() => handleViewProfile(activeMenuConversation.peerId)}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <User className="h-3.5 w-3.5 text-slate-400" />
            View profile
          </button>
          <button
            type="button"
            onClick={() => {
              setDeleteConfirmPeerId(activeMenuConversation.peerId);
              setOpenMenuPeerId(null);
              setMenuPosition(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Trash2 className="h-3.5 w-3.5 text-slate-400" />
            Delete chat
          </button>
          <button
            type="button"
            onClick={() => {
              setBlockOptionsPeerId(activeMenuConversation.peerId);
              setOpenMenuPeerId(null);
              setMenuPosition(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <ShieldBan className="h-3.5 w-3.5 text-slate-400" />
            Block user
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={() =>
              handleReportChat(activeMenuConversation.peerId, activeMenuConversation.label)
            }
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-50"
          >
            <Flag className="h-3.5 w-3.5" />
            {actionPeerId === activeMenuConversation.peerId ? 'Working...' : 'Report chat'}
          </button>
        </div>
      )}

      <AppDialogView
        open={Boolean(deleteConfirmPeerId && deleteConfirmConversation)}
        tone="danger"
        title="Delete chat?"
        message={`This will remove all messages with ${
          deleteConfirmConversation?.label ?? 'this user'
        }. This action cannot be undone.`}
        confirmLabel="Yes, delete"
        onCancel={() => setDeleteConfirmPeerId(null)}
        onConfirm={async () => {
          const peerId = deleteConfirmPeerId;
          if (!peerId) return;
          setDeleteConfirmPeerId(null);
          await handleDeleteChat(peerId);
        }}
      />

      {blockOptionsPeerId && blockOptionsConversation && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-slate-900">Block user</h3>
            <p className="mt-1.5 text-xs text-slate-600">
              Choose how you want to block {blockOptionsConversation.label}.
            </p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  if (!blockOptionsPeerId) return;
                  void handleBlockMessagingOnly(blockOptionsPeerId);
                }}
                className="block w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {actionPeerId === blockOptionsPeerId
                  ? 'Working...'
                  : 'Block user from messaging me'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!blockOptionsPeerId) return;
                  void handleBlockProfileUser(blockOptionsPeerId);
                }}
                className="block w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {actionPeerId === blockOptionsPeerId ? 'Working...' : 'Block user profile'}
              </button>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setBlockOptionsPeerId(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxImageUrl && (
        <div
          className={`fixed inset-0 z-[140] flex items-center justify-center overflow-hidden p-3 transition-all duration-200 ease-out sm:p-4 ${
            lightboxVisible ? 'bg-black/85 opacity-100' : 'bg-black/0 opacity-0'
          }`}
          onClick={closeLightbox}
        >
          <div
            className={`relative transform transition-all duration-200 ease-out ${
              lightboxVisible ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={lightboxImageUrl}
              alt={lightboxImageAlt}
              className="h-auto w-auto max-h-[calc(100dvh-4.5rem)] max-w-[calc(100vw-1.5rem)] rounded-2xl object-contain shadow-2xl sm:max-h-[calc(100dvh-5rem)] sm:max-w-[calc(100vw-3rem)]"
            />
            <button
              type="button"
              onClick={closeLightbox}
              className="absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-black/15 bg-white/95 text-slate-900 shadow-lg transition hover:scale-105 hover:bg-white"
              aria-label="Close image preview"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {itemPreviewPopup && (
        <div
          className={`fixed inset-0 z-[145] flex items-center justify-center overflow-hidden p-4 transition-all duration-200 ease-out ${
            itemPreviewPopupVisible ? 'bg-black/70 opacity-100 backdrop-blur-[2px]' : 'bg-black/0 opacity-0'
          }`}
          onClick={closeItemPreviewPopup}
        >
          <div
            className={`w-full max-w-sm overflow-hidden rounded-3xl bg-white shadow-2xl transition-all duration-200 ease-out ${
              itemPreviewPopupVisible
                ? 'translate-y-0 scale-100 opacity-100'
                : 'translate-y-2 scale-95 opacity-0'
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="relative aspect-[4/3] w-full max-h-[50dvh] overflow-hidden bg-slate-100">
              {itemPreviewPopup.imageUrl ? (
                <img
                  src={itemPreviewPopup.imageUrl}
                  alt={itemPreviewPopup.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-sm font-medium text-slate-400">
                  No image available
                </div>
              )}
              {itemPreviewPopup.price ? (
                <span className="absolute bottom-3 left-3 rounded-full bg-slate-900/85 px-3 py-1 text-xs font-bold text-white backdrop-blur-sm">
                  {formatItemPrice(itemPreviewPopup.price)}
                </span>
              ) : null}
              <button
                type="button"
                onClick={closeItemPreviewPopup}
                className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow-md backdrop-blur-sm transition hover:bg-white"
                aria-label="Close item preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-500">
                Marketplace listing
              </p>
              <p className="mt-1 text-base font-bold text-slate-900">{itemPreviewPopup.title}</p>
              {itemPreviewPopup.description ? (
                <p className="mt-2 max-h-28 overflow-y-auto text-sm leading-relaxed text-slate-600">
                  {itemPreviewPopup.description}
                </p>
              ) : (
                <p className="mt-2 text-sm text-slate-500">No description available.</p>
              )}
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => openItemPage(itemPreviewPopup.url)}
                  className="flex-1 rounded-full bg-gradient-to-br from-rose-500 to-pink-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 active:scale-[0.98]"
                >
                  Open listing
                </button>
                <button
                  type="button"
                  onClick={closeItemPreviewPopup}
                  className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {itemPreviewActionContext && (
        <div
          className={`fixed inset-0 z-[146] flex items-center justify-center bg-black/25 p-3 transition-all duration-200 ${
            itemPreviewActionVisible ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={closeItemPreviewActionModal}
        >
          <div
            className={`w-full max-w-[13rem] rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl transition-all duration-200 ${
              itemPreviewActionVisible
                ? 'translate-y-0 scale-100 opacity-100'
                : 'translate-y-2 scale-95 opacity-0'
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => handleItemPreviewAction('preview')}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5 text-slate-500" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                onClick={() => handleItemPreviewAction('page')}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                <span>Open Page</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function MessagesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-4 py-10">
          <p className="text-sm text-slate-500">Loading messages...</p>
        </div>
      }
    >
      <MessagesPageContent />
    </Suspense>
  );
}
