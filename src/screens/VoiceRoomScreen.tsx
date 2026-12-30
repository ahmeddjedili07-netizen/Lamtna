import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Power,
  Share2,
  Trophy,
  Lock,
  Unlock,
  Mic,
  MicOff,
  Gift,
  LayoutGrid,
  Send,
  Smile,
  Music,
  Swords,
  MessageSquare,
  Sliders,
  ShieldCheck,
  History,
  UserX,
  Volume2,
  VolumeX,
  ChevronRight,
  ChevronLeft,
  X,
  Armchair,
  Crown,
  Camera,
  Heart,
  MessageCircle,
  AtSign,
  Copy,
  MoreHorizontal,
  Image as ImageIcon,
  RefreshCw,
  Loader2,
  Eye,
  Sparkles,
  Check,
  Users,
  LogOut,
} from 'lucide-react';
import { APP_IMAGES, GIFTS_CATALOG } from '../data/assets';
import { readAndCompressImage } from '../utils/imageUpload';
import { ClanLevelCard } from '../components/ClanLevelCard';
import {
  fetchWessalGifts,
  fetchWessalRoomBackgrounds,
  matchLegendaryGift,
  WESSAL_GIFT_CATEGORIES,
  type GiftCategoryId,
  type WessalStorageItem,
} from '../services/wessalStorage';
import {
  broadcastRoomGiftEvent,
  leaveRoomSeatInFirestore,
  settleLuckyDrawInFirestore,
  subscribeLuckyGiftConfigFirestore,
  subscribeLuckyWinners,
  subscribeRoomGiftEvents,
  ensurePersonalRoomInFirestore,
  subscribeRoomSeats,
  takeRoomSeatInFirestore,
  updateRoomSeatStateInFirestore,
  type LuckyWinnerDoc,
  type RoomSeatDoc,
} from '../lib/appFirestore';
import {
  LUCKY_GIFTS_CATALOG,
  createDefaultLuckyPrices,
  type LuckyGiftConfig,
  type LuckyGiftId,
  type LuckyRecipientSnapshot,
} from '../types/luckyGifts';
import { executeServerLuckyDraw, fetchLuckyConfig } from '../services/luckyGiftsApi';
import { LuckyGiftArtwork } from '../components/LuckyGiftArtwork';
import {
  LuckyGiftFlightOverlay,
  type LuckyFlightEvent,
  type LuckyWinBannerEvent,
} from '../components/LuckyGiftFlightOverlay';
import { ComboSendButton, triggerLightHaptic } from '../components/ComboSendButton';
import { SvgaPlayer } from '../components/SvgaPlayer';
import { AlphaVideoPlayer } from '../components/AlphaVideoPlayer';
import { GiftVideoThumbnail } from '../components/GiftVideoThumbnail';
import { VoiceWaveRing } from '../components/VoiceWaveRing';
import { isOwnedAssetActive, type OwnedStoreAsset } from '../utils/storeInventory';
import type {
  MicAppearance,
  MicLayoutCount,
  PkMode,
  RoomChatMessage,
  RoomSettingsState,
  SocialUser,
  UserProfile,
} from '../types/app';
import { AvatarCircle, RoyalImage } from '../components/AvatarWithFrame';
import {
  CharmMiniBadge,
  CountryFlag,
  GiftVectorIcon,
  HostGoldBadge,
  MicSeatIcon,
  ReactionVectorIcon,
  VipMiniBadge,
  WealthMiniBadge,
} from '../components/LuxuryAssets';

interface SelectableGift {
  id: string;
  name: string;
  subtitle?: string;
  categoryLabel: string;
  unitPrice: number;
  kind: 'vector' | 'video' | 'svga' | 'image' | 'lucky';
  url?: string;
  previewUrl?: string;
  audioUrl?: string;
  luckyGiftId?: LuckyGiftId;
}

interface PlayingGiftItem {
  key: string;
  id: string;
  name: string;
  senderName: string;
  senderAvatar?: string;
  recipientName?: string;
  quantity: number;
  videoUrl?: string;
  svgaUrl?: string;
  imageUrl?: string;
  audioUrl?: string;
  isPreview?: boolean;
}

interface VoiceRoomProps {
  roomId?: string;
  profile: UserProfile;
  coins: number;
  roomState: RoomSettingsState;
  users?: SocialUser[];
  equippedWave?: OwnedStoreAsset | null;
  equippedEntry?: OwnedStoreAsset | null;
  onUpdateRoom: (patch: Partial<RoomSettingsState>) => void;
  onAddLog: (action: string) => void;
  onSendGift: (
    giftId: string,
    giftName: string,
    price: number,
    options?: {
      quantity?: number;
      categoryLabel?: string;
      roomId?: string;
      unitPrice?: number;
      recipients?: { uid: string; name: string }[];
    },
  ) => boolean | Promise<boolean>;
  onCoinsSynced?: (newBalance: number) => void;
  onOpenWallet?: () => void;
  onOpenUserProfile?: (user: SocialUser) => void;
  onOpenChat?: (user: SocialUser) => void;
  onToggleFollow?: (userId: string) => void;
  onToast: (msg: string) => void;
  onExit: () => void;
}

const MIC_LAYOUTS: MicLayoutCount[] = [5, 9, 10, 15, 17, 20, 24, 30];
const PK_MODES: PkMode[] = ['1V1 PK', '4V4 PK', '6V6 PK', '9V9 PK'];
const REACTIONS = ['smile', 'heart', 'clap', 'fire', 'star', 'music'];

export const VoiceRoomScreen: React.FC<VoiceRoomProps> = ({
  roomId = '__default__',
  profile,
  coins,
  roomState,
  users = [],
  equippedWave = null,
  equippedEntry = null,
  onUpdateRoom,
  onAddLog,
  onSendGift,
  onCoinsSynced,
  onOpenWallet,
  onOpenUserProfile,
  onOpenChat,
  onToggleFollow,
  onToast,
  onExit,
}) => {
  const activeWave = isOwnedAssetActive(equippedWave) ? equippedWave : null;
  const activeEntry = isOwnedAssetActive(equippedEntry) ? equippedEntry : null;
  const [showEntryBanner, setShowEntryBanner] = useState<boolean>(!!activeEntry);
  useEffect(() => {
    if (!activeEntry) {
      setShowEntryBanner(false);
      return;
    }
    setShowEntryBanner(true);
    const t = window.setTimeout(() => setShowEntryBanner(false), 6500);
    return () => window.clearTimeout(t);
  }, [activeEntry?.fullPath]);
  const [miniProfileUser, setMiniProfileUser] = useState<SocialUser | null>(null);
  const [chatTab, setChatTab] = useState<'all' | 'chat' | 'gifts'>('all');
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState<RoomChatMessage[]>([
    {
      id: 'rc-welcome',
      sender: 'النظام',
      kind: 'system',
      text: `مرحبًا بك في الغرفة ${roomState.roomName || ''}`.trim(),
    },
  ]);

  const openSenderMiniProfile = (senderName: string) => {
    if (senderName === profile.name) return;
    const match = users.find((u) => u.name === senderName || u.name.startsWith(senderName));
    if (match) setMiniProfileUser(match);
  };

  const [myMuted, setMyMuted] = useState(false);
  const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
  const [showToolsDrawer, setShowToolsDrawer] = useState(false);
  const [showMicLayoutSheet, setShowMicLayoutSheet] = useState(false);
  const [pendingLayout, setPendingLayout] = useState<MicLayoutCount | null>(null);
  const [showMicAppearanceSheet, setShowMicAppearanceSheet] = useState(false);
  const [showPkSheet, setShowPkSheet] = useState(false);
  const [showLockModal, setShowLockModal] = useState(false);
  const [pinDraft, setPinDraft] = useState(roomState.lockPin || '');
  const [showGiftTray, setShowGiftTray] = useState(false);
  const [showReactionTray, setShowReactionTray] = useState(false);
  const [showMusicSheet, setShowMusicSheet] = useState(false);
  const [showShareSheet, setShowShareSheet] = useState(false);
  const [roomSubPage, setRoomSubPage] = useState<'menu' | 'name' | 'topic' | 'admins' | 'logs' | 'banned' | null>(null);
  const [nameDraft, setNameDraft] = useState(roomState.roomName);
  const [topicDraft, setTopicDraft] = useState(roomState.roomTopic);
  const [topicDescDraft, setTopicDescDraft] = useState(roomState.roomTopicDesc);
  const [giftQueue, setGiftQueue] = useState<PlayingGiftItem[]>([]);
  const [activeGift, setActiveGift] = useState<PlayingGiftItem | null>(null);
  const giftTimerRef = useRef<number | null>(null);
  const localBroadcastIdsRef = useRef<Set<string>>(new Set());
  const [selectedGift, setSelectedGift] = useState<SelectableGift | null>(null);
  const [giftQty, setGiftQty] = useState<1 | 5 | 10>(1);
  const [sendingGift, setSendingGift] = useState(false);

  // Real-time Firestore mic seat occupants (zero fake occupants!)
  const [liveSeats, setLiveSeats] = useState<Record<number, RoomSeatDoc>>({});
  const [selectedRecipientSeats, setSelectedRecipientSeats] = useState<number[]>([]);

  // Lucky Gifts config, real winners feed & interactive flight overlay
  const [luckyConfig, setLuckyConfig] = useState<LuckyGiftConfig>({
    enabled: true,
    winRatePercent: 25,
    prices: createDefaultLuckyPrices(),
    updatedAt: '',
  });
  const [luckyWinners, setLuckyWinners] = useState<LuckyWinnerDoc[]>([]);
  const [luckyFlights, setLuckyFlights] = useState<LuckyFlightEvent[]>([]);
  const [luckyWinBanner, setLuckyWinBanner] = useState<LuckyWinBannerEvent | null>(null);
  const winBannerTimerRef = useRef<number | null>(null);

  // Zero-lag COMBO state, haptic rapid-tap & optimistic FIFO send queue
  interface ComboSessionState {
    gift: SelectableGift;
    qty: 1 | 5 | 10;
    recipients: LuckyRecipientSnapshot[];
    recipientLabel: string;
    allOccupiedSelected: boolean;
    unitPrice: number;
    totalCoinsPerTap: number;
    count: number;
    tapTick: number;
  }
  interface ComboQueueJob {
    id: string;
    gift: SelectableGift;
    qty: 1 | 5 | 10;
    recipients: LuckyRecipientSnapshot[];
    recipientLabel: string;
    unitPrice: number;
    totalCoins: number;
    tapNumber: number;
  }
  const [comboSession, setComboSession] = useState<ComboSessionState | null>(null);
  const [showLowBalanceModal, setShowLowBalanceModal] = useState(false);
  const confirmedCoinsRef = useRef<number>(coins);
  const pendingCostRef = useRef<number>(0);
  const comboQueueRef = useRef<ComboQueueJob[]>([]);
  const queueRunningRef = useRef<boolean>(false);
  const comboAbortedRef = useRef<boolean>(false);
  const comboSeqRef = useRef<number>(0);
  const comboMetaRef = useRef<{ key: string; tapCount: number; giftTotal: number }>({
    key: '',
    tapCount: 0,
    giftTotal: 0,
  });

  useEffect(() => {
    if (!queueRunningRef.current && pendingCostRef.current === 0) {
      confirmedCoinsRef.current = coins;
    }
  }, [coins]);

  const pushLuckyFlight = useCallback((ev: LuckyFlightEvent) => {
    setLuckyFlights((prev) => [...prev.slice(-13), ev]);
  }, []);

  const removeLuckyFlight = useCallback((key: string) => {
    setLuckyFlights((prev) => prev.filter((item) => item.key !== key));
  }, []);

  const showWinBannerPop = useCallback((banner: LuckyWinBannerEvent) => {
    if (winBannerTimerRef.current !== null) {
      window.clearTimeout(winBannerTimerRef.current);
    }
    setLuckyWinBanner(banner);
    winBannerTimerRef.current = window.setTimeout(() => {
      setLuckyWinBanner(null);
      winBannerTimerRef.current = null;
    }, 2200);
  }, []);

  const [showRoomBgSheet, setShowRoomBgSheet] = useState(false);
  const [roomBgItems, setRoomBgItems] = useState<WessalStorageItem[]>([]);
  const [roomBgStatus, setRoomBgStatus] = useState<'idle' | 'loading' | 'ok' | 'empty' | 'unauthorized' | 'error'>('idle');
  const [giftTrayTab, setGiftTrayTab] = useState<'default' | 'lucky_system' | GiftCategoryId>('default');
  const [storageLegendaryGifts, setStorageLegendaryGifts] = useState<WessalStorageItem[]>([]);
  const [storageGiftCategories, setStorageGiftCategories] = useState<Record<GiftCategoryId, WessalStorageItem[]>>({
    legendary: [],
    countries: [],
    custom: [],
    girls: [],
    love: [],
    lucky: [],
    occasions: [],
    normal: [],
  });
  const [storageGiftStatus, setStorageGiftStatus] = useState<'idle' | 'loading' | 'ok' | 'empty' | 'unauthorized' | 'error'>('idle');
  const [storageGiftError, setStorageGiftError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const roomCoverInputRef = useRef<HTMLInputElement>(null);

  const enqueueGiftPlayback = (item: PlayingGiftItem) => {
    setGiftQueue((prev) => [...prev.slice(-10), item]);
  };

  const finishActiveGift = () => {
    if (giftTimerRef.current !== null) {
      window.clearTimeout(giftTimerRef.current);
      giftTimerRef.current = null;
    }
    setActiveGift(null);
  };

  useEffect(() => {
    if (activeGift || giftQueue.length === 0) return;
    const [next, ...rest] = giftQueue;
    setGiftQueue(rest);
    setActiveGift(next);
  }, [activeGift, giftQueue]);

  useEffect(() => {
    if (!activeGift) return;
    if (giftTimerRef.current !== null) {
      window.clearTimeout(giftTimerRef.current);
    }

    // Play companion audio.mp3 track when a gift folder includes separate sound
    let companionAudio: HTMLAudioElement | null = null;
    if (activeGift.audioUrl && roomState.giftSounds) {
      try {
        companionAudio = new Audio(activeGift.audioUrl);
        companionAudio.volume = 1;
        void companionAudio.play().catch(() => {});
      } catch {
        companionAudio = null;
      }
    }

    // Safety max duration so queued gifts never get stuck
    const maxMs = activeGift.videoUrl
      ? 25000
      : activeGift.svgaUrl
        ? 8000
        : activeGift.imageUrl
          ? 4500
          : 2800;
    giftTimerRef.current = window.setTimeout(() => {
      setActiveGift(null);
      giftTimerRef.current = null;
    }, maxMs);
    return () => {
      if (giftTimerRef.current !== null) {
        window.clearTimeout(giftTimerRef.current);
        giftTimerRef.current = null;
      }
      if (companionAudio) {
        try {
          companionAudio.pause();
          companionAudio.currentTime = 0;
        } catch {
          // ignore
        }
      }
    };
  }, [activeGift, roomState.giftSounds]);

  // Subscribe to real-time gift events sent by other participants in this room
  useEffect(() => {
    if (!roomId || roomId === '__default__') return;
    return subscribeRoomGiftEvents(roomId, (ev) => {
      if (localBroadcastIdsRef.current.has(ev.id)) return;
      if (ev.senderUid === profile.id) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `rev-${ev.id}`,
          sender: ev.senderName,
          senderAvatar: ev.senderAvatar,
          kind: 'gift',
          text: `أرسل ${ev.giftName}${ev.quantity > 1 ? ` ×${ev.quantity}` : ''}${ev.recipientName ? ` إلى ${ev.recipientName}` : ' إلى الغرفة'} (${ev.totalCoins.toLocaleString('en-US')} كونز)`,
          giftId: ev.giftId,
        },
      ]);
      if (roomState.giftEffects) {
        if (ev.isLucky && ev.luckyGiftId) {
          pushLuckyFlight({
            key: `rev-lky-${ev.id}`,
            giftId: ev.luckyGiftId,
            giftName: ev.giftName,
            senderName: ev.senderName,
            quantity: ev.quantity || 1,
            targetSeats: Array.isArray(ev.recipientSeats) ? ev.recipientSeats : [],
            isWin: Boolean(ev.isWin),
            multiplier: Number(ev.multiplier || 0),
            prizeCoins: Number(ev.prizeCoins || 0),
            mode: 'cinematic',
          });
        } else {
          enqueueGiftPlayback({
            key: `rev-${ev.id}`,
            id: ev.giftId,
            name: ev.giftName,
            senderName: ev.senderName,
            senderAvatar: ev.senderAvatar,
            recipientName: ev.recipientName,
            quantity: ev.quantity || 1,
            videoUrl: ev.videoUrl,
            svgaUrl: ev.svgaUrl,
            imageUrl: ev.imageUrl,
          });
        }
      }
    });
  }, [roomId, profile.id, roomState.giftEffects]);

  // Live subscription to real mic seat occupants in Firestore
  const isFirestoreRoom = Boolean(roomId && roomId !== '__default__');
  useEffect(() => {
    if (!isFirestoreRoom) {
      setLiveSeats({});
      return;
    }
    if (profile.id && roomId === profile.id) {
      void ensurePersonalRoomInFirestore(roomId, {
        uid: profile.id,
        name: profile.name,
        country: profile.country,
        title: roomState.roomName,
      });
    }
    return subscribeRoomSeats(roomId, setLiveSeats);
  }, [roomId, isFirestoreRoom, profile.id]);

  // Live subscription to Lucky Gifts config & real winners log
  useEffect(() => {
    let active = true;
    fetchLuckyConfig()
      .then((res) => {
        if (!active) return;
        setLuckyConfig(res.config);
      })
      .catch(() => {});
    const unsubCfg = subscribeLuckyGiftConfigFirestore((cfg) => {
      if (cfg && active) setLuckyConfig(cfg);
    });
    const unsubWin = subscribeLuckyWinners((rows) => {
      if (active) setLuckyWinners(rows);
    });
    return () => {
      active = false;
      unsubCfg();
      unsubWin();
    };
  }, []);

  const loadStorageRoomBgs = async () => {
    setRoomBgStatus('loading');
    const res = await fetchWessalRoomBackgrounds();
    setRoomBgItems(res.items.filter((i) => i.kind === 'image'));
    setRoomBgStatus(res.status);
  };

  const loadStorageRoomGifts = async () => {
    setStorageGiftStatus('loading');
    setStorageGiftError(null);
    const res = await fetchWessalGifts();
    setStorageLegendaryGifts(res.legendaryItems);
    setStorageGiftCategories(res.categories);
    setStorageGiftError(res.errorMessage || null);
    setStorageGiftStatus(res.status);
  };

  useEffect(() => {
    if (showRoomBgSheet && roomBgStatus === 'idle') {
      void loadStorageRoomBgs();
    }
  }, [showRoomBgSheet, roomBgStatus]);

  useEffect(() => {
    if (showGiftTray && storageGiftStatus === 'idle') {
      void loadStorageRoomGifts();
    }
  }, [showGiftTray, storageGiftStatus]);

  const handleRoomCoverFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readAndCompressImage(file, 640, 0.8);
      onUpdateRoom({ roomCover: dataUrl });
      onAddLog('تحديث صورة الغرفة من المعرض');
      onToast('تم تحديث صورة الغرفة بنجاح');
    } catch {
      onToast('تعذر تحميل صورة الغرفة');
    }
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Effective mic occupants strictly reflect real Firebase accounts in Firestore rooms
  const effectiveSeats: Record<
    number,
    { uid?: string; accountId?: string; name: string; avatar: string; muted: boolean; reaction?: string }
  > = isFirestoreRoom
    ? Object.fromEntries(
        Object.entries(liveSeats).map(([k, seat]) => [
          Number(k),
          {
            uid: seat.uid,
            accountId: seat.accountId,
            name: seat.name,
            avatar: seat.avatar || '',
            muted: seat.muted,
            reaction: seat.reaction || undefined,
          },
        ]),
      )
    : roomState.seatOccupants;

  const occupiedMicRecipients: LuckyRecipientSnapshot[] = Object.entries(effectiveSeats)
    .map(([seatKey, occ]) => ({
      seatNum: Number(seatKey),
      uid: occ.uid || '',
      accountId: occ.accountId,
      name: occ.name,
      avatar: occ.avatar || undefined,
    }))
    .filter((r) => Boolean(r.uid) && r.seatNum >= 1 && r.seatNum <= roomState.micLayout)
    .sort((a, b) => a.seatNum - b.seatNum);

  // Keep selected recipients strictly in sync with currently occupied real mic seats
  useEffect(() => {
    const validSet = new Set(occupiedMicRecipients.map((r) => r.seatNum));
    setSelectedRecipientSeats((prev) => {
      const pruned = prev.filter((s) => validSet.has(s));
      if (pruned.length === prev.length) return prev;
      return pruned;
    });
  }, [occupiedMicRecipients.map((r) => `${r.seatNum}:${r.uid}`).join('|')]);

  const mySeatNumber = Number(
    Object.entries(effectiveSeats).find(([, occ]) =>
      occ.uid ? occ.uid === profile.id : occ.name === profile.name,
    )?.[0] ?? 0,
  );

  const selectedRecipientsList: LuckyRecipientSnapshot[] = occupiedMicRecipients.filter((r) =>
    selectedRecipientSeats.includes(r.seatNum),
  );
  const allOccupiedSelected =
    occupiedMicRecipients.length > 0 &&
    selectedRecipientsList.length === occupiedMicRecipients.length;

  const toggleRecipientSeat = (seatNum: number) => {
    setSelectedRecipientSeats((prev) =>
      prev.includes(seatNum) ? prev.filter((s) => s !== seatNum) : [...prev, seatNum],
    );
  };

  const toggleAllOccupiedSeats = () => {
    if (occupiedMicRecipients.length === 0) return;
    if (allOccupiedSelected) {
      setSelectedRecipientSeats([]);
    } else {
      setSelectedRecipientSeats(occupiedMicRecipients.map((r) => r.seatNum));
    }
  };

  const visibleMessages = messages.filter((m) => {
    if (chatTab === 'all') return true;
    if (chatTab === 'chat') return m.kind === 'chat' || m.kind === 'join';
    return m.kind === 'gift' || m.kind === 'system';
  });

  const handleSendMessage = () => {
    const trimmed = inputText.trim();
    if (!trimmed) return;
    if (!roomState.textChatEnabled) {
      onToast('الدردشة الكتابية مغلقة حاليًا من إعدادات الغرفة');
      return;
    }
    setMessages((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}`,
        sender: profile.name,
        senderAvatar: profile.avatar,
        kind: 'chat',
        text: trimmed,
        vipTier: profile.vipTier,
        wealthLevel: profile.wealthLevel,
      },
    ]);
    setInputText('');
  };

  const handleTakeSeat = async (seat: number) => {
    if (roomState.lockedSeats.includes(seat)) {
      onToast('هذا الميكروفون مقفل حاليًا');
      setSelectedSeat(null);
      return;
    }
    const existing = effectiveSeats[seat];
    if (existing && existing.uid && existing.uid !== profile.id) {
      onToast(`هذا الميكروفون مشغول حالياً بواسطة ${existing.name}`);
      setSelectedSeat(null);
      return;
    }
    if (mySeatNumber === seat) {
      setSelectedSeat(null);
      onToast(`أنت بالفعل على الميكروفون ${seat}`);
      return;
    }
    setSelectedSeat(null);
    if (isFirestoreRoom && profile.id) {
      const res = await takeRoomSeatInFirestore(roomId, {
        seatNum: seat,
        previousSeatNum:
          mySeatNumber > 0 && liveSeats[mySeatNumber]?.uid === profile.id
            ? mySeatNumber
            : undefined,
        uid: profile.id,
        accountId: profile.accountId,
        name: profile.name,
        avatar: profile.avatar,
        muted: myMuted,
        roomMeta: {
          title: roomState.roomName,
          country: profile.country,
        },
      });
      if (!res.ok) {
        onToast(res.message || 'تعذر الجلوس على الميكروفون — تحقق من الاتصال وصلاحيات الغرفة');
        return;
      }
    } else {
      const nextOcc = { ...roomState.seatOccupants };
      if (mySeatNumber > 0) delete nextOcc[mySeatNumber];
      nextOcc[seat] = {
        uid: profile.id,
        accountId: profile.accountId,
        name: profile.name,
        avatar: profile.avatar,
        muted: myMuted,
      };
      onUpdateRoom({ seatOccupants: nextOcc });
    }
    onAddLog(`الانتقال إلى مقعد الميكروفون رقم ${seat}`);
    onToast(`أنت الآن على الميكروفون ${seat}`);
  };

  const handleLeaveMySeat = async () => {
    if (mySeatNumber <= 0) {
      setSelectedSeat(null);
      return;
    }
    const seatToLeave = mySeatNumber;
    setSelectedSeat(null);
    if (isFirestoreRoom) {
      await leaveRoomSeatInFirestore(roomId, seatToLeave);
    } else {
      const nextOcc = { ...roomState.seatOccupants };
      delete nextOcc[seatToLeave];
      onUpdateRoom({ seatOccupants: nextOcc });
    }
    onAddLog(`مغادرة مقعد الميكروفون رقم ${seatToLeave}`);
    onToast('تم النزول من الميكروفون');
  };

  const handleToggleSeatLock = (seat: number) => {
    const isLocked = roomState.lockedSeats.includes(seat);
    const nextLocked = isLocked
      ? roomState.lockedSeats.filter((s) => s !== seat)
      : [...roomState.lockedSeats, seat];
    onUpdateRoom({ lockedSeats: nextLocked });
    onAddLog(isLocked ? `فتح قفل الميكروفون رقم ${seat}` : `قفل الميكروفون رقم ${seat}`);
    setSelectedSeat(null);
    onToast(isLocked ? 'تم فتح الميكروفون' : 'تم قفل الميكروفون');
  };

  const handleConfirmLayout = () => {
    if (!pendingLayout) return;
    if (isFirestoreRoom) {
      // Only remove seats exceeding the new layout; real seats <= pendingLayout remain live
      Object.keys(liveSeats).forEach((k) => {
        const num = Number(k);
        if (num > pendingLayout && liveSeats[num]?.uid === profile.id) {
          void leaveRoomSeatInFirestore(roomId, num);
        }
      });
      onUpdateRoom({ micLayout: pendingLayout });
    } else {
      const nextOcc: RoomSettingsState['seatOccupants'] = {};
      if (roomState.seatOccupants[1]) nextOcc[1] = roomState.seatOccupants[1];
      onUpdateRoom({ micLayout: pendingLayout, seatOccupants: nextOcc });
    }
    onAddLog(`ضبط عدد مواقف الميكروفون على ${pendingLayout}`);
    setPendingLayout(null);
    setShowMicLayoutSheet(false);
    onToast(`تم تغيير وضع المايك إلى ${pendingLayout} Mic`);
  };

  const handleSelectAppearance = (appearance: MicAppearance) => {
    onUpdateRoom({ micAppearance: appearance });
    onAddLog(
      `تغيير مظهر الميكروفون إلى ${appearance === 'sofa' ? 'أريكة' : appearance === 'mic' ? 'مايك ذهبي' : 'تاج'}`
    );
    setShowMicAppearanceSheet(false);
    onToast('تم تحديث مظهر الميكروفونات');
  };

  const handleSavePin = () => {
    if (pinDraft.length === 4) {
      onUpdateRoom({ isLocked: true, lockPin: pinDraft });
      onAddLog('قفل الغرفة بكلمة مرور');
      setShowLockModal(false);
      onToast('تم قفل الغرفة بنجاح');
    } else {
      onUpdateRoom({ isLocked: false, lockPin: '' });
      onAddLog('فتح الغرفة للجميع');
      setShowLockModal(false);
      onToast('تم فتح قفل الغرفة');
    }
  };

  const syncDisplayedCoins = useCallback(() => {
    const next = Math.max(0, confirmedCoinsRef.current - pendingCostRef.current);
    onCoinsSynced?.(next);
  }, [onCoinsSynced]);

  const abortComboForInsufficientCoins = useCallback(
    (realBalance?: number) => {
      comboAbortedRef.current = true;
      comboQueueRef.current = [];
      pendingCostRef.current = 0;
      if (typeof realBalance === 'number' && Number.isFinite(realBalance)) {
        confirmedCoinsRef.current = Math.max(0, realBalance);
      }
      onCoinsSynced?.(Math.max(0, confirmedCoinsRef.current));
      comboMetaRef.current = { key: '', tapCount: 0, giftTotal: 0 };
      setComboSession(null);
      triggerLightHaptic([35, 35, 35]);
      setShowLowBalanceModal(true);
    },
    [onCoinsSynced],
  );

  const processComboQueue = useCallback(async () => {
    if (queueRunningRef.current) return;
    queueRunningRef.current = true;
    try {
      while (comboQueueRef.current.length > 0 && !comboAbortedRef.current) {
        const job = comboQueueRef.current.shift();
        if (!job) break;
        const recipientCount = job.recipients.length;
        const recipientNames = job.recipients.map((r) => r.name);
        const recipientUids = job.recipients.map((r) => r.uid);
        const recipientSeats = job.recipients.map((r) => r.seatNum);

        if (job.gift.kind === 'lucky' && job.gift.luckyGiftId) {
          const apiRes = await executeServerLuckyDraw({
            requestId: job.id,
            roomId: roomId || 'room_default',
            giftId: job.gift.luckyGiftId,
            quantity: job.qty,
            recipients: job.recipients,
            senderName: profile.name,
            senderAvatar: profile.avatar,
          });

          if (!apiRes.ok || !apiRes.draw) {
            pendingCostRef.current = Math.max(0, pendingCostRef.current - job.totalCoins);
            syncDisplayedCoins();
            onToast(apiRes.error || 'تعذر تنفيذ السحب على الخادم حالياً');
            continue;
          }

          const draw = apiRes.draw;
          const settlement = await settleLuckyDrawInFirestore(draw);
          if (!settlement.ok) {
            if (settlement.reason === 'insufficient') {
              abortComboForInsufficientCoins(settlement.balance);
              return;
            }
            pendingCostRef.current = Math.max(0, pendingCostRef.current - job.totalCoins);
            syncDisplayedCoins();
            onToast(settlement.message);
            continue;
          }

          // Release reserved cost and lock in authoritative confirmed balance
          pendingCostRef.current = Math.max(0, pendingCostRef.current - job.totalCoins);
          confirmedCoinsRef.current = settlement.newBalance;
          syncDisplayedCoins();

          if (draw.isWin) {
            triggerLightHaptic([25, 30, 35], { sound: roomState.giftSounds, isWin: true });
            showWinBannerPop({
              key: `win-${draw.drawId}`,
              senderName: profile.name,
              giftName: draw.giftName,
              multiplier: draw.multiplier,
              prizeCoins: draw.prizeCoins,
            });
            setMessages((prev) => [
              ...prev.slice(-80),
              {
                id: `g-lky-${draw.drawId}`,
                sender: profile.name,
                senderAvatar: profile.avatar,
                kind: 'gift',
                text: `فاز بمضاعف ×${draw.multiplier} من ${draw.giftName} (+${draw.prizeCoins.toLocaleString('en-US')} كونز)!`,
                giftId: draw.giftId,
                wealthLevel: profile.wealthLevel,
              },
            ]);
          } else if (job.tapNumber === 1) {
            setMessages((prev) => [
              ...prev.slice(-80),
              {
                id: `g-lky-${draw.drawId}`,
                sender: profile.name,
                senderAvatar: profile.avatar,
                kind: 'gift',
                text: `أرسل ${draw.giftName}${job.qty > 1 ? ` ×${job.qty}` : ''} إلى ${job.recipientLabel}`,
                giftId: draw.giftId,
                wealthLevel: profile.wealthLevel,
              },
            ]);
          }

          if (isFirestoreRoom && profile.id) {
            void broadcastRoomGiftEvent(roomId, {
              senderUid: profile.id,
              senderName: profile.name,
              senderAvatar: profile.avatar,
              recipientName: job.recipientLabel,
              recipientUids,
              recipientNames,
              recipientSeats,
              giftId: draw.giftId,
              giftName: draw.giftName,
              categoryLabel: 'هدايا الحظ',
              quantity: job.qty,
              unitPrice: draw.unitPrice,
              totalCoins: draw.totalCost,
              isLucky: true,
              luckyGiftId: draw.giftId,
              isWin: draw.isWin,
              multiplier: draw.multiplier,
              prizeCoins: draw.prizeCoins,
              drawId: draw.drawId,
            }).then((evId) => {
              if (evId) localBroadcastIdsRef.current.add(evId);
            });
          }
        } else {
          const ok = await Promise.resolve(
            onSendGift(job.gift.id, job.gift.name, job.unitPrice * recipientCount, {
              quantity: job.qty,
              categoryLabel: job.gift.categoryLabel,
              roomId: roomId || 'room_default',
              unitPrice: job.unitPrice,
              recipients: job.recipients.map((r) => ({ uid: r.uid, name: r.name })),
            }),
          );
          if (!ok) {
            abortComboForInsufficientCoins(confirmedCoinsRef.current);
            return;
          }
          pendingCostRef.current = Math.max(0, pendingCostRef.current - job.totalCoins);
          confirmedCoinsRef.current = Math.max(0, confirmedCoinsRef.current - job.totalCoins);
          syncDisplayedCoins();

          const videoUrl = job.gift.kind === 'video' ? job.gift.url : undefined;
          const svgaUrl = job.gift.kind === 'svga' ? job.gift.url : undefined;
          const imageUrl =
            job.gift.kind === 'image' ? job.gift.url : job.gift.previewUrl;

          if (job.tapNumber === 1) {
            setMessages((prev) => [
              ...prev.slice(-80),
              {
                id: `g-${job.id}`,
                sender: profile.name,
                senderAvatar: profile.avatar,
                kind: 'gift',
                text: `أرسل ${job.gift.name}${job.qty > 1 ? ` ×${job.qty}` : ''} إلى ${job.recipientLabel} (-${job.totalCoins.toLocaleString('en-US')} كونز)`,
                giftId: job.gift.id,
                wealthLevel: profile.wealthLevel,
              },
            ]);
            if (roomState.giftEffects) {
              enqueueGiftPlayback({
                key: `loc-${job.id}`,
                id: job.gift.id,
                name: job.gift.name,
                senderName: profile.name,
                senderAvatar: profile.avatar,
                recipientName: job.recipientLabel,
                quantity: job.qty,
                videoUrl,
                svgaUrl,
                imageUrl,
                audioUrl: job.gift.audioUrl,
              });
            }
          }

          if (isFirestoreRoom && profile.id) {
            void broadcastRoomGiftEvent(roomId, {
              senderUid: profile.id,
              senderName: profile.name,
              senderAvatar: profile.avatar,
              recipientName: job.recipientLabel,
              recipientUids,
              recipientNames,
              recipientSeats,
              giftId: job.gift.id,
              giftName: job.gift.name,
              categoryLabel: job.gift.categoryLabel,
              quantity: job.qty,
              unitPrice: job.unitPrice,
              totalCoins: job.totalCoins,
              videoUrl,
              svgaUrl,
              imageUrl,
            }).then((evId) => {
              if (evId) localBroadcastIdsRef.current.add(evId);
            });
          }
        }
      }
    } finally {
      queueRunningRef.current = false;
      if (comboQueueRef.current.length > 0 && !comboAbortedRef.current) {
        void processComboQueue();
      } else {
        comboAbortedRef.current = false;
      }
    }
  }, [
    abortComboForInsufficientCoins,
    isFirestoreRoom,
    onSendGift,
    onToast,
    profile.avatar,
    profile.id,
    profile.name,
    profile.wealthLevel,
    roomId,
    roomState.giftEffects,
    roomState.giftSounds,
    showWinBannerPop,
    syncDisplayedCoins,
  ]);

  const enqueueInstantGiftTap = useCallback(
    (
      session: {
        gift: SelectableGift;
        qty: 1 | 5 | 10;
        recipients: LuckyRecipientSnapshot[];
        recipientLabel: string;
        allOccupiedSelected: boolean;
        unitPrice: number;
        totalCoinsPerTap: number;
      },
      origin?: { x: number; y: number },
      skipHaptic = false,
    ) => {
      // Check optimistic balance immediately (zero negative balance, instant warning!)
      const available = confirmedCoinsRef.current - pendingCostRef.current;
      if (available < session.totalCoinsPerTap) {
        abortComboForInsufficientCoins(available > 0 ? confirmedCoinsRef.current : undefined);
        return;
      }

      // 0ms haptic feedback + 0ms optimistic balance deduction + 0ms counter update
      if (!skipHaptic) {
        triggerLightHaptic(25, { sound: roomState.giftSounds });
      }
      comboAbortedRef.current = false;
      pendingCostRef.current += session.totalCoinsPerTap;
      syncDisplayedCoins();

      const seq = ++comboSeqRef.current;
      const reqId = `lkycmb-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 7)}`;

      const comboKey = `${session.gift.id}|${session.qty}|${session.recipients
        .map((r) => `${r.seatNum}:${r.uid}`)
        .join('|')}`;
      const sameCombo = comboMetaRef.current.key === comboKey;
      const nextTapCount = sameCombo ? comboMetaRef.current.tapCount + 1 : 1;
      // 1 -> 1,2,3... | 5 -> 5,10,15... | 10 -> 10,20,30...
      const nextCount = sameCombo ? comboMetaRef.current.giftTotal + session.qty : session.qty;
      comboMetaRef.current = { key: comboKey, tapCount: nextTapCount, giftTotal: nextCount };
      const nextTapNumber = nextTapCount;

      setComboSession((prev) => ({
        ...session,
        count: nextCount,
        tapTick: (prev?.tapTick ?? 0) + 1,
      }));

      // 0ms overlapping flight animation from exact COMBO button position to selected real mic seats
      if (roomState.giftEffects && session.gift.kind === 'lucky') {
        pushLuckyFlight({
          key: `cmb-fly-${reqId}`,
          giftId: session.gift.id,
          giftName: session.gift.name,
          senderName: profile.name,
          quantity: session.qty,
          targetSeats: session.recipients.map((r) => r.seatNum),
          isWin: false,
          multiplier: 0,
          prizeCoins: 0,
          mode: 'fast_combo',
          startX: origin?.x,
          startY: origin?.y,
          hideWinBanner: true,
        });
      }

      // Push into non-blocking background queue (server draw + atomic Firestore settlement)
      comboQueueRef.current.push({
        id: reqId,
        gift: session.gift,
        qty: session.qty,
        recipients: session.recipients,
        recipientLabel: session.recipientLabel,
        unitPrice: session.unitPrice,
        totalCoins: session.totalCoinsPerTap,
        tapNumber: nextTapNumber,
      });
      void processComboQueue();
    },
    [
      abortComboForInsufficientCoins,
      processComboQueue,
      profile.name,
      pushLuckyFlight,
      roomState.giftEffects,
      roomState.giftSounds,
      syncDisplayedCoins,
    ],
  );

  const handleComboTap = useCallback(
    (origin: { x: number; y: number }) => {
      if (!comboSession) return;
      if (comboSession.gift.kind === 'lucky' && !luckyConfig.enabled) {
        onToast('نظام هدايا الحظ متوقف مؤقتاً من قبل الإدارة');
        setComboSession(null);
        return;
      }
      const liveUnitPrice =
        comboSession.gift.kind === 'lucky' && comboSession.gift.luckyGiftId
          ? luckyConfig.prices[comboSession.gift.luckyGiftId] || comboSession.unitPrice
          : comboSession.unitPrice;
      const totalCoinsPerTap = liveUnitPrice * comboSession.qty * comboSession.recipients.length;
      enqueueInstantGiftTap(
        {
          gift: comboSession.gift,
          qty: comboSession.qty,
          recipients: comboSession.recipients,
          recipientLabel: comboSession.recipientLabel,
          allOccupiedSelected: comboSession.allOccupiedSelected,
          unitPrice: liveUnitPrice,
          totalCoinsPerTap,
        },
        origin,
        true,
      );
    },
    [comboSession, enqueueInstantGiftTap, luckyConfig.enabled, luckyConfig.prices, onToast],
  );

  const handleComboExpire = useCallback(() => {
    comboMetaRef.current = { key: '', tapCount: 0, giftTotal: 0 };
    setComboSession(null);
  }, []);

  const executeSendSelectedGift = (giftToSend: SelectableGift, qty: 1 | 5 | 10 = giftQty) => {
    if (sendingGift) return;

    // Require real selected mic occupants (zero fake targets!)
    if (selectedRecipientsList.length === 0) {
      onToast(
        occupiedMicRecipients.length === 0
          ? 'لا يوجد مستخدمون على المايكات حالياً لإرسال الهدية إليهم'
          : 'اختر مستلماً واحداً على الأقل من صور أصحاب المايكات بالأعلى',
      );
      return;
    }

    if (giftToSend.kind === 'lucky' && !luckyConfig.enabled) {
      onToast('نظام هدايا الحظ متوقف مؤقتاً من قبل الإدارة');
      return;
    }

    const recipientCount = selectedRecipientsList.length;
    const recipientNames = selectedRecipientsList.map((r) => r.name);
    const recipientLabel = allOccupiedSelected
      ? `كل المقاعد (${recipientCount})`
      : recipientNames.join('، ');
    const effectiveUnitPrice =
      giftToSend.kind === 'lucky' && giftToSend.luckyGiftId
        ? luckyConfig.prices[giftToSend.luckyGiftId] || giftToSend.unitPrice
        : giftToSend.unitPrice;
    const totalCoins = effectiveUnitPrice * qty * recipientCount;

    const available = confirmedCoinsRef.current - pendingCostRef.current;
    if (available < totalCoins) {
      triggerLightHaptic([35, 35, 35]);
      setShowLowBalanceModal(true);
      return;
    }

    // Close gift tray IMMEDIATELY and pop up luxury COMBO button for rapid tapping!
    setShowGiftTray(false);
    setSendingGift(false);

    enqueueInstantGiftTap({
      gift: giftToSend,
      qty,
      recipients: [...selectedRecipientsList],
      recipientLabel,
      allOccupiedSelected,
      unitPrice: effectiveUnitPrice,
      totalCoinsPerTap: totalCoins,
    });
  };

  const handlePreviewGiftInRoom = (gift: SelectableGift) => {
    setShowGiftTray(false);
    enqueueGiftPlayback({
      key: `prev-${Date.now()}`,
      id: gift.id,
      name: gift.name,
      senderName: profile.name,
      senderAvatar: profile.avatar,
      quantity: 1,
      videoUrl: gift.kind === 'video' ? gift.url : undefined,
      svgaUrl: gift.kind === 'svga' ? gift.url : undefined,
      imageUrl: gift.kind === 'image' ? gift.url : gift.previewUrl,
      audioUrl: gift.audioUrl,
      isPreview: true,
    });
  };

  const handleTriggerReaction = (kind: string) => {
    const targetSeat = mySeatNumber;
    if (targetSeat <= 0) {
      setShowReactionTray(false);
      onToast('اجلس على أحد المايكات أولاً لاستخدام التفاعلات');
      return;
    }
    if (isFirestoreRoom) {
      void updateRoomSeatStateInFirestore(roomId, targetSeat, { reaction: kind });
      window.setTimeout(() => {
        void updateRoomSeatStateInFirestore(roomId, targetSeat, { reaction: null });
      }, 2200);
    } else {
      const occ = roomState.seatOccupants[targetSeat];
      if (occ) {
        const nextOcc = { ...roomState.seatOccupants, [targetSeat]: { ...occ, reaction: kind } };
        onUpdateRoom({ seatOccupants: nextOcc });
        window.setTimeout(() => {
          onUpdateRoom({
            seatOccupants: {
              ...nextOcc,
              [targetSeat]: { ...occ, reaction: undefined },
            },
          });
        }, 2200);
      }
    }
    setShowReactionTray(false);
  };

  const seatsCount = roomState.micLayout;
  const gridColsClass =
    seatsCount <= 5
      ? 'grid-cols-5'
      : seatsCount <= 10
      ? 'grid-cols-5'
      : seatsCount <= 15
      ? 'grid-cols-5'
      : seatsCount <= 20
      ? 'grid-cols-5'
      : 'grid-cols-6';

  return (
    <div className="relative min-h-screen w-full overflow-hidden flex flex-col bg-[#140729]">
      <input
        ref={roomCoverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleRoomCoverFile}
      />
      {/* Theater Stage Backdrop */}
      <div className="fixed inset-0 -z-10 pointer-events-none">
        <RoyalImage
          src={roomState.roomCover || APP_IMAGES.voiceRoomStage}
          alt="مسرح الغرفة الصوتية البنفسجي"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#1A0836]/75 via-[#1C0838]/35 to-[#0D051C]/92" />
      </div>

      {/* Equipped Transparent Room Entry Effect */}
      {showEntryBanner && activeEntry && (
        <div className="fixed inset-x-0 top-16 z-40 pointer-events-none flex flex-col items-center justify-center gap-2 px-4">
          <div className="w-48 h-48 sm:w-56 sm:h-56 flex items-center justify-center">
            {activeEntry.kind === 'video' ? (
              <AlphaVideoPlayer url={activeEntry.url} alt={activeEntry.name} className="w-full h-full" />
            ) : activeEntry.kind === 'svga' ? (
              <SvgaPlayer url={activeEntry.url} alt={activeEntry.name} className="w-full h-full" />
            ) : (
              <img
                src={activeEntry.url}
                alt={activeEntry.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain drop-shadow-[0_0_24px_rgba(255,215,0,0.45)]"
              />
            )}
          </div>
          <span className="px-4 py-1 rounded-full bg-black/55 border border-[#FFD700]/55 text-xs font-extrabold text-[#FFE066] shadow-lg">
            دخل {profile.name} إلى الغرفة
          </span>
        </div>
      )}

      {/* True Full-Screen Edge-to-Edge Live Gift Playback (MP4 Video with Sound / Transparent Alpha / SVGA) */}
      {activeGift && (
        <div
          key={activeGift.key}
          className="fixed inset-0 z-[70] pointer-events-none flex items-center justify-center"
        >
          {activeGift.videoUrl ? (
            <div className="fixed inset-0 w-screen h-screen overflow-hidden">
              <AlphaVideoPlayer
                url={activeGift.videoUrl}
                alt={activeGift.name}
                loop={false}
                muted={!roomState.giftSounds}
                fullScreen
                maxWidth={720}
                onEnded={finishActiveGift}
                className="w-full h-full"
              />
            </div>
          ) : activeGift.svgaUrl ? (
            <div className="fixed inset-0 w-screen h-screen flex items-center justify-center">
              <SvgaPlayer
                url={activeGift.svgaUrl}
                alt={activeGift.name}
                loops={1}
                onFinished={finishActiveGift}
                className="w-full h-full"
              />
            </div>
          ) : activeGift.imageUrl ? (
            <div className="fixed inset-0 w-screen h-screen flex items-center justify-center bg-black/30">
              <img
                src={activeGift.imageUrl}
                alt={activeGift.name}
                referrerPolicy="no-referrer"
                className="w-full h-full max-w-[92vw] max-h-[82vh] object-contain drop-shadow-[0_0_32px_rgba(255,215,0,0.5)]"
              />
            </div>
          ) : (
            <div className="animate-gift-rise flex flex-col items-center justify-center">
              <GiftVectorIcon giftId={activeGift.id} className="w-40 h-40 sm:w-48 sm:h-48 drop-shadow-[0_0_35px_rgba(255,215,0,0.65)]" />
            </div>
          )}

          {/* Top-right subtle close button */}
          <button
            type="button"
            onClick={finishActiveGift}
            aria-label="إغلاق العرض"
            className="pointer-events-auto fixed top-5 right-5 z-[80] w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/25 backdrop-blur-md flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Compact bottom banner floating over the full-screen video (never a bubble hiding the gift!) */}
          <div className="pointer-events-auto fixed bottom-6 inset-x-0 z-[80] flex justify-center px-4">
            <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-black/60 backdrop-blur-md border border-[#FFD700]/65 shadow-[0_0_24px_rgba(255,215,0,0.35)] max-w-[92vw]">
              {activeGift.senderAvatar && (
                <AvatarCircle
                  src={activeGift.senderAvatar}
                  alt={activeGift.senderName}
                  sizeClass="w-7 h-7"
                  ringClass="border border-[#FFD700]/85"
                />
              )}
              <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                <span className="text-[#FFE066] ml-1">{activeGift.senderName}</span>
                <span className="text-white/90">
                  {activeGift.isPreview ? 'يعاين' : 'أرسل'} {activeGift.name}
                </span>
                {activeGift.recipientName && !activeGift.isPreview && (
                  <span className="text-purple-200 mr-1">← {activeGift.recipientName}</span>
                )}
                {activeGift.quantity > 1 && (
                  <span className="mr-1.5 text-amber-300 font-black tabular-nums">×{activeGift.quantity}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Multi-Flight Overlapping Lucky Gift Animation */}
      <LuckyGiftFlightOverlay
        events={luckyFlights}
        onRemove={removeLuckyFlight}
        winBanner={luckyWinBanner}
      />

      {/* Luxury Winged Rapid-Tap COMBO Button */}
      <ComboSendButton
        visible={Boolean(comboSession) && !showGiftTray}
        count={comboSession?.count ?? 1}
        tapTick={comboSession?.tapTick ?? 0}
        giftId={comboSession?.gift.id ?? ''}
        giftName={comboSession?.gift.name ?? ''}
        giftKind={comboSession?.gift.kind ?? 'lucky'}
        giftPreviewUrl={comboSession?.gift.previewUrl || comboSession?.gift.url}
        senderName={profile.name}
        costPerTap={comboSession?.totalCoinsPerTap ?? 0}
        soundEnabled={roomState.giftSounds}
        onTap={handleComboTap}
        onExpire={handleComboExpire}
      />

      {/* Sleek Insufficient Balance Alert Modal (matches reference video) */}
      {showLowBalanceModal && (
        <div
          className="fixed inset-0 z-[85] bg-black/65 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setShowLowBalanceModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-gradient-to-b from-[#23103A] to-[#120620] border border-[#FFD700]/45 p-6 text-center space-y-4 shadow-[0_0_40px_rgba(0,0,0,0.65)]"
          >
            <h3 className="text-base font-extrabold text-[#FFE066]">تذكير</h3>
            <p className="text-sm font-bold text-white/95 leading-relaxed">
              رصيد الحساب غير كافٍ، يرجى إعادة الشحن
            </p>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowLowBalanceModal(false)}
                className="flex-1 h-10 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold text-white/85 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLowBalanceModal(false);
                  if (onOpenWallet) {
                    onOpenWallet();
                  } else {
                    onToast('قم بشحن رصيدك من صفحة المحفظة');
                  }
                }}
                className="flex-1 h-10 rounded-full bg-gradient-to-l from-[#A855F7] to-[#7C3AED] hover:brightness-110 text-xs font-extrabold text-white shadow-[0_0_16px_rgba(168,85,247,0.45)] cursor-pointer"
              >
                إعادة الشحن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Room Top Bar */}
      <header className="relative z-20 max-w-4xl w-full mx-auto px-4 pt-4 pb-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <AvatarCircle
            src={roomState.roomCover || APP_IMAGES.roomFriends}
            alt={roomState.roomName}
            sizeClass="w-10 h-10"
            ringClass="border border-[#FFD700]/75"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
                {roomState.roomName}
              </h1>
              {roomState.isLocked && <Lock className="w-3.5 h-3.5 text-[#FFD700] shrink-0" />}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] text-purple-200/85 tabular-nums whitespace-nowrap">
                {roomState.roomTag} · ID:{profile.accountId || '—'}
              </p>
              <ClanLevelCard
                level={Math.min(9, Math.max(1, Math.ceil((profile.wealthLevel || 1) / 10)))}
                agencyName={profile.agencyName || 'وكالة لمتنا الرسمية'}
                agencyId={profile.agencyId || 'LMT-001'}
                compact
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/40 border border-white/15 text-xs font-bold text-white tabular-nums">
            <Trophy className="w-3.5 h-3.5 text-amber-300" />
            <span>0</span>
          </span>
          <button
            type="button"
            onClick={() => setShowShareSheet(true)}
            aria-label="مشاركة الغرفة"
            className="w-9 h-9 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center text-white cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onExit}
            aria-label="مغادرة الغرفة"
            className="w-9 h-9 rounded-full bg-black/45 hover:bg-rose-600/80 flex items-center justify-center text-white cursor-pointer"
          >
            <Power className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Active PK Banner if Enabled */}
      {roomState.pkMode && (
        <div className="relative z-10 max-w-md w-full mx-auto px-4 my-1">
          <div className="rounded-xl bg-gradient-to-r from-rose-700/85 via-purple-900/90 to-blue-700/85 border border-[#FFD700]/50 px-4 py-1.5 flex items-center justify-between text-xs font-extrabold text-white shadow-lg">
            <span>الفريق الأحمر: 0</span>
            <span className="gold-gradient-text font-luxury-serif">{roomState.pkMode}</span>
            <span>الفريق الأزرق: 0</span>
          </div>
        </div>
      )}

      {/* Mic Seat Grid */}
      <div className="relative z-10 max-w-2xl w-full mx-auto px-3 sm:px-6 pt-3 pb-4">
        <div className={`grid ${gridColsClass} gap-x-2 gap-y-3 sm:gap-y-4 place-items-center`}>
          {Array.from({ length: seatsCount }, (_, idx) => {
            const seatNum = idx + 1;
            const occ = effectiveSeats[seatNum];
            const isLocked = roomState.lockedSeats.includes(seatNum);
            const isCompact = seatsCount >= 24;
            return (
              <button
                key={seatNum}
                type="button"
                data-mic-seat={seatNum}
                onClick={() => setSelectedSeat(seatNum)}
                className="group relative flex flex-col items-center gap-1 focus:outline-none cursor-pointer"
              >
                <div
                  className={`relative rounded-full flex items-center justify-center transition-all ${
                    isCompact ? 'w-11 h-11 sm:w-13 sm:h-13' : 'w-13 h-13 sm:w-16 sm:h-16'
                  } ${
                    occ
                      ? 'ring-2 ring-[#FFD700] shadow-[0_0_16px_rgba(255,215,0,0.45)]'
                      : isLocked
                      ? 'bg-[#2B1554]/80 border border-rose-300/40 text-rose-200'
                      : 'bg-[#2B1459]/75 hover:bg-[#3B1C78]/85 border border-purple-300/35 text-purple-200/85'
                  }`}
                >
                  {occ ? (
                    <>
                      {activeWave && (occ.name === profile.name || seatNum === 1) && (
                        <div className="pointer-events-none absolute -inset-3.5 sm:-inset-4 z-0">
                          <VoiceWaveRing
                            url={activeWave.url}
                            kind={activeWave.kind}
                            alt={activeWave.name}
                            className="w-full h-full"
                          />
                        </div>
                      )}
                      <AvatarCircle
                        src={occ.avatar}
                        alt={occ.name}
                        sizeClass="w-full h-full relative z-10"
                        ringClass="border-0"
                      />
                      {occ.muted && (
                        <span className="absolute -bottom-0.5 -left-0.5 z-20 w-4 h-4 rounded-full bg-rose-600 flex items-center justify-center text-white">
                          <MicOff className="w-2.5 h-2.5" />
                        </span>
                      )}
                      {occ.reaction && (
                        <div className="absolute -top-2 left-1/2 -translate-x-1/2 z-20 animate-bounce">
                          <ReactionVectorIcon kind={occ.reaction} className="w-7 h-7" />
                        </div>
                      )}
                    </>
                  ) : isLocked ? (
                    <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
                  ) : (
                    <MicSeatIcon variant={roomState.micAppearance} className="w-5 h-5 sm:w-6 sm:h-6" />
                  )}
                </div>
                <span className="text-[11px] font-semibold text-white/85 tabular-nums truncate max-w-[60px]">
                  {occ ? occ.name : seatNum}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Chat Feed & Side Widget */}
      <div className="relative z-10 flex-1 flex flex-col max-w-2xl w-full mx-auto px-4 pb-2 min-h-[210px]">
        <div className="flex items-center gap-5 mb-2 text-xs sm:text-sm font-bold">
          {[
            { id: 'all' as const, label: 'الجميع' },
            { id: 'chat' as const, label: 'الدردشة' },
            { id: 'gifts' as const, label: 'هدايا' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setChatTab(t.id)}
              className={`cursor-pointer pb-1 transition-colors ${
                chatTab === t.id
                  ? 'text-white border-b-2 border-purple-300'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 max-h-56 overflow-y-auto royal-scroll space-y-2 pr-1">
          {visibleMessages.map((msg) => (
            <div key={msg.id} className="flex items-start">
              {msg.kind === 'system' ? (
                <div className="rounded-xl bg-[#2A1454]/85 border border-purple-300/20 px-3 py-2 text-xs sm:text-sm text-purple-100 leading-relaxed max-w-[92%]">
                  <span className="font-bold text-amber-300 ml-1">إشعار:</span>
                  {msg.text}
                </div>
              ) : msg.kind === 'gift' ? (
                <div className="rounded-2xl bg-gradient-to-l from-amber-900/80 via-[#38133D]/85 to-purple-950/80 border border-[#FFD700]/50 px-3 py-2 text-xs sm:text-sm text-amber-100 flex items-center gap-2.5 max-w-[95%] shadow-lg">
                  <AvatarCircle
                    src={msg.senderAvatar || profile.avatar}
                    alt={msg.sender}
                    sizeClass="w-8 h-8"
                    ringClass="border border-[#FFD700]/80"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="font-extrabold text-[#FFE066] ml-1.5">{msg.sender}</span>
                    <span className="text-amber-50">{msg.text}</span>
                  </div>
                  {msg.giftId && <GiftVectorIcon giftId={msg.giftId} className="w-7 h-7 shrink-0" />}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openSenderMiniProfile(msg.sender)}
                  className="text-right rounded-2xl bg-black/50 hover:bg-black/65 backdrop-blur-md border border-white/12 px-3 py-2 text-xs sm:text-sm text-white flex items-start gap-2.5 max-w-[94%] shadow-md cursor-pointer transition-colors"
                >
                  <AvatarCircle
                    src={msg.senderAvatar || APP_IMAGES.roomFriends}
                    alt={msg.sender}
                    sizeClass="w-8 h-8 mt-0.5"
                    ringClass={
                      msg.kind === 'join'
                        ? 'border border-purple-300/75'
                        : 'border border-[#FFD700]/60'
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                      <span className="font-extrabold text-[#FFE066]">{msg.sender}</span>
                      {msg.vipTier && (
                        <VipMiniBadge tier={msg.vipTier} className="scale-75 origin-right -ml-2" />
                      )}
                      {msg.wealthLevel && (
                        <WealthMiniBadge level={msg.wealthLevel} className="scale-80 origin-right" />
                      )}
                    </div>
                    <p className={`leading-snug ${msg.kind === 'join' ? 'text-purple-200/90 font-semibold' : 'text-white/95'}`}>
                      {msg.text}
                    </p>
                  </div>
                </button>
              )}
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>
      </div>

      {/* Bottom Controls Bar */}
      <div className="relative z-20 max-w-2xl w-full mx-auto px-4 pb-5 pt-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 flex items-center px-3 gap-2">
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
              placeholder="فلنقل مرحبا..."
              className="flex-1 bg-transparent text-sm text-white placeholder:text-white/50 focus:outline-none min-w-0"
            />
            <button
              type="button"
              onClick={handleSendMessage}
              aria-label="إرسال"
              className="w-8 h-8 rounded-full bg-purple-600 hover:bg-purple-500 flex items-center justify-center text-white cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const nextMuted = !myMuted;
              setMyMuted(nextMuted);
              if (isFirestoreRoom && mySeatNumber > 0) {
                void updateRoomSeatStateInFirestore(roomId, mySeatNumber, { muted: nextMuted });
              }
              onToast(nextMuted ? 'تم كتم الميكروفون' : 'تم تشغيل الميكروفون');
            }}
            aria-label="التحكم بالمايك"
            className={`w-11 h-11 rounded-full flex items-center justify-center border cursor-pointer shrink-0 ${
              myMuted
                ? 'bg-rose-600/80 border-rose-300/60 text-white'
                : 'bg-black/45 border-white/20 text-white hover:bg-black/65'
            }`}
          >
            {myMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowReactionTray(true)}
            aria-label="تفاعلات"
            className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/65 border border-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <Smile className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setShowGiftTray(true)}
            aria-label="إرسال هدية"
            className="w-11 h-11 rounded-full bg-gradient-to-br from-[#F59E0B] via-[#D97706] to-[#92400E] border border-[#FEF08A]/70 flex items-center justify-center text-white shadow-[0_0_16px_rgba(245,158,11,0.5)] cursor-pointer shrink-0"
          >
            <Gift className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setShowToolsDrawer(true)}
            aria-label="إعدادات الغرفة"
            className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/65 border border-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <LayoutGrid className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Seat Action Sheet */}
      {selectedSeat !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setSelectedSeat(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white text-slate-900 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void handleTakeSeat(selectedSeat)}
              className="w-full py-4 text-base font-bold border-b border-slate-200 hover:bg-slate-50 cursor-pointer"
            >
              {mySeatNumber === selectedSeat
                ? `أنت على الميكروفون (${selectedSeat})`
                : `احصل على هذا الميكروفون (${selectedSeat})`}
            </button>
            {mySeatNumber === selectedSeat && (
              <button
                type="button"
                onClick={() => void handleLeaveMySeat()}
                className="w-full py-4 text-base font-bold text-rose-600 border-b border-slate-200 hover:bg-rose-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>النزول من الميكروفون</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleToggleSeatLock(selectedSeat)}
              className="w-full py-4 text-base font-bold border-b border-slate-200 hover:bg-slate-50 cursor-pointer"
            >
              {roomState.lockedSeats.includes(selectedSeat) ? 'فتح الميكروفون' : 'قفل الميكروفون'}
            </button>
            <button
              type="button"
              onClick={() => void handleTakeSeat(selectedSeat)}
              className="w-full py-4 text-base font-bold border-b-4 border-slate-100 hover:bg-slate-50 cursor-pointer"
            >
              انتقل إلى هنا
            </button>
            <button
              type="button"
              onClick={() => setSelectedSeat(null)}
              className="w-full py-4 text-base font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Room Tools Drawer */}
      {showToolsDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowToolsDrawer(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-[#1A1033] border-t border-purple-300/25 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-extrabold text-white mb-4">اعدادات الغرفة</h2>
            <div className="grid grid-cols-4 gap-3 mb-5">
              {[
                {
                  label: 'دردشة كتابي',
                  icon: <MessageSquare className="w-5 h-5" />,
                  active: roomState.textChatEnabled,
                  onClick: () => {
                    onUpdateRoom({ textChatEnabled: !roomState.textChatEnabled });
                    onToast(!roomState.textChatEnabled ? 'تم تفعيل الدردشة الكتابية' : 'تم إيقاف الدردشة الكتابية');
                  },
                },
                {
                  label: roomState.isLocked ? 'فتح الغرفة' : 'قفل الغرفة',
                  icon: roomState.isLocked ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />,
                  active: roomState.isLocked,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowLockModal(true);
                  },
                },
                {
                  label: 'وضع المايك',
                  icon: <LayoutGrid className="w-5 h-5" />,
                  active: false,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowMicLayoutSheet(true);
                  },
                },
                {
                  label: 'مظهر المايك',
                  icon: <Crown className="w-5 h-5" />,
                  active: false,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowMicAppearanceSheet(true);
                  },
                },
                {
                  label: 'PK',
                  icon: <Swords className="w-5 h-5 text-rose-400" />,
                  active: !!roomState.pkMode,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowPkSheet(true);
                  },
                },
                {
                  label: 'إعدادات الغرفة',
                  icon: <Sliders className="w-5 h-5" />,
                  active: false,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setRoomSubPage('menu');
                  },
                },
                {
                  label: 'خلفية الروم',
                  icon: <ImageIcon className="w-5 h-5 text-[#FFD700]" />,
                  active: showRoomBgSheet,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowRoomBgSheet(true);
                  },
                },
              ].map((tool) => (
                <button
                  key={tool.label}
                  type="button"
                  onClick={tool.onClick}
                  className="flex flex-col items-center gap-2 p-2 rounded-2xl hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
                      tool.active
                        ? 'bg-purple-600 border-purple-300 text-white'
                        : 'bg-white/10 border-white/10 text-purple-100'
                    }`}
                  >
                    {tool.icon}
                  </div>
                  <span className="text-[11px] font-semibold text-white/90 text-center leading-tight">
                    {tool.label}
                  </span>
                </button>
              ))}
            </div>

            <h3 className="text-sm font-bold text-purple-200/85 mb-3">كويك سويتش</h3>
            <div className="grid grid-cols-4 gap-3">
              {[
                {
                  label: 'تأثير الهدية',
                  icon: <Gift className="w-5 h-5" />,
                  active: roomState.giftEffects,
                  onClick: () => onUpdateRoom({ giftEffects: !roomState.giftEffects }),
                },
                {
                  label: 'تشغيل الموسيقى',
                  icon: <Music className="w-5 h-5" />,
                  active: false,
                  onClick: () => {
                    setShowToolsDrawer(false);
                    setShowMusicSheet(true);
                  },
                },
                {
                  label: 'صوت الهدايا',
                  icon: roomState.giftSounds ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />,
                  active: roomState.giftSounds,
                  onClick: () => onUpdateRoom({ giftSounds: !roomState.giftSounds }),
                },
                {
                  label: 'شاشة عائمة',
                  icon: <ShieldCheck className="w-5 h-5" />,
                  active: roomState.publicScreenFloating,
                  onClick: () => onUpdateRoom({ publicScreenFloating: !roomState.publicScreenFloating }),
                },
              ].map((sw) => (
                <button
                  key={sw.label}
                  type="button"
                  onClick={sw.onClick}
                  className="flex flex-col items-center gap-2 p-2 rounded-2xl hover:bg-white/10 cursor-pointer"
                >
                  <div
                    className={`w-11 h-11 rounded-full flex items-center justify-center border ${
                      sw.active
                        ? 'bg-purple-600/80 border-purple-300 text-white'
                        : 'bg-white/10 border-white/10 text-white/60'
                    }`}
                  >
                    {sw.icon}
                  </div>
                  <span className="text-[11px] font-medium text-white/85 text-center leading-tight">
                    {sw.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mic Layout Selector Sheet */}
      {showMicLayoutSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowMicLayoutSheet(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-[#191130] border-t border-purple-300/25 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-extrabold text-white mb-4">وضع المايك</h2>
            <div className="grid grid-cols-4 gap-2.5">
              {MIC_LAYOUTS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setPendingLayout(cnt)}
                  className={`h-12 rounded-xl text-sm font-bold border transition-colors cursor-pointer tabular-nums ${
                    roomState.micLayout === cnt
                      ? 'bg-purple-600 border-purple-300 text-white'
                      : 'bg-white/10 border-white/10 text-white/85 hover:bg-white/15'
                  }`}
                >
                  {cnt} Mic
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Layout Switch Modal */}
      {pendingLayout && (
        <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xs rounded-3xl bg-white text-slate-900 p-6 text-center shadow-2xl">
            <h3 className="text-lg font-extrabold mb-2">تذكير</h3>
            <p className="text-sm text-slate-600 mb-6 leading-relaxed">
              سيتم إخراج جميع المستخدمين في الغرفة من الميكروفون. هل أنت متأكد من تبديل عدد مقاعد الميكروفون إلى {pendingLayout}؟
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPendingLayout(null)}
                className="h-11 rounded-full bg-slate-100 text-slate-700 font-bold text-sm cursor-pointer hover:bg-slate-200"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmLayout}
                className="h-11 rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-white font-bold text-sm cursor-pointer hover:brightness-110"
              >
                تحقق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mic Appearance Sheet */}
      {showMicAppearanceSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowMicAppearanceSheet(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-[#191130] border-t border-purple-300/25 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-extrabold text-white mb-5">مظهر الميكروفون</h2>
            <div className="grid grid-cols-3 gap-4 pb-3">
              {[
                { id: 'sofa' as const, label: 'أريكة ملكية', icon: <Armchair className="w-7 h-7" /> },
                { id: 'mic' as const, label: 'مايك ذهبي', icon: <Mic className="w-7 h-7 text-amber-300" /> },
                { id: 'crown' as const, label: 'تاج VIP', icon: <Crown className="w-7 h-7 text-purple-300" /> },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectAppearance(opt.id)}
                  className={`py-4 rounded-2xl border flex flex-col items-center gap-2 cursor-pointer transition-colors ${
                    roomState.micAppearance === opt.id
                      ? 'bg-purple-600/40 border-[#FFD700] text-white'
                      : 'bg-white/5 border-white/15 text-white/80 hover:bg-white/10'
                  }`}
                >
                  {opt.icon}
                  <span className="text-xs font-bold">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PK Mode Sheet */}
      {showPkSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowPkSheet(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-[#191130] border-t border-purple-300/25 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-extrabold text-white mb-1">اختر وضع PK</h2>
            <p className="text-xs text-white/60 mb-4">سيتم تحديد الفائز بناءً على قيمة الهدايا خلال الجولة</p>
            <div className="grid grid-cols-2 gap-3 mb-4">
              {PK_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    onUpdateRoom({ pkMode: mode });
                    setShowPkSheet(false);
                    onToast(`تم تفعيل وضع ${mode}`);
                  }}
                  className={`h-12 rounded-xl font-extrabold text-sm border cursor-pointer ${
                    roomState.pkMode === mode
                      ? 'bg-rose-600 border-amber-300 text-white'
                      : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            {roomState.pkMode && (
              <button
                type="button"
                onClick={() => {
                  onUpdateRoom({ pkMode: null });
                  setShowPkSheet(false);
                  onToast('تم إنهاء وضع PK');
                }}
                className="w-full h-11 rounded-full bg-white/10 hover:bg-white/15 text-sm font-bold text-white cursor-pointer"
              >
                إيقاف PK
              </button>
            )}
          </div>
        </div>
      )}

      {/* Room Lock PIN Modal */}
      {showLockModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowLockModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-[#1C1238] border border-purple-300/35 p-6 shadow-2xl text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-extrabold text-white mb-2">قفل الغرفة</h3>
            <p className="text-xs text-purple-200/80 mb-5">تعيين كلمة مرور (4 أرقام) لغرفتك</p>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={pinDraft}
              onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="w-full h-13 rounded-xl bg-black/45 border border-purple-400/50 text-center text-2xl font-extrabold tracking-[0.5em] text-white mb-5 focus:outline-none focus:border-[#FFD700] tabular-nums"
            />
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setShowLockModal(false)}
                className="h-11 rounded-full bg-white/10 text-white text-sm font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSavePin}
                className="h-11 rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-white text-sm font-bold cursor-pointer"
              >
                تحقق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gift Tray (Combined lamtnad + wisallive Storage gifts + Select & Send Bar) */}
      {showGiftTray && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowGiftTray(false)}
        >
          <div
            className="w-full max-w-lg max-h-[84vh] flex flex-col rounded-t-3xl bg-[#160E2A] border-t border-[#FFD700]/45 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header + Real Mic Occupants Recipient Bar + Tabs */}
            <div className="px-5 pt-4 pb-2 shrink-0 border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-base font-extrabold text-white truncate">صندوق الهدايا الملكية</h2>
                  <span className="px-2 py-0.5 rounded-full bg-purple-600/35 border border-purple-400/35 text-[10px] font-bold text-purple-100 truncate max-w-[140px]">
                    {selectedRecipientsList.length === 0
                      ? 'اختر مستلماً'
                      : allOccupiedSelected
                        ? `كل المقاعد (${selectedRecipientsList.length})`
                        : selectedRecipientsList.length === 1
                          ? `إلى: ${selectedRecipientsList[0].name}`
                          : `${selectedRecipientsList.length} مستلمين`}
                  </span>
                </div>
                <span className="text-sm font-extrabold text-amber-300 tabular-nums shrink-0">
                  {coins.toLocaleString('en-US')} كونز
                </span>
              </div>

              {/* REAL MIC-OCCUPANTS RECIPIENT PICKER (ZERO MOCK USERS / ZERO VIEWERS) */}
              <div className="rounded-2xl bg-black/35 border border-white/10 px-2.5 py-2">
                <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar">
                  <button
                    type="button"
                    disabled={occupiedMicRecipients.length === 0}
                    onClick={toggleAllOccupiedSeats}
                    className={`shrink-0 h-10 px-3 rounded-xl text-[11px] font-extrabold border flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      allOccupiedSelected
                        ? 'bg-gradient-to-l from-[#FFD700] to-[#D97706] border-[#FEF08A] text-[#1A0826]'
                        : 'bg-white/10 border-white/15 text-amber-200 hover:bg-white/15'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>كل المقاعد</span>
                  </button>

                  {occupiedMicRecipients.length === 0 ? (
                    <span className="text-[11px] text-purple-200/75 whitespace-nowrap px-2">
                      لا يوجد مستخدمون على المايكات — اجلس على مايك أولاً
                    </span>
                  ) : (
                    occupiedMicRecipients.map((occ) => {
                      const isPicked = selectedRecipientSeats.includes(occ.seatNum);
                      return (
                        <button
                          key={`${occ.seatNum}-${occ.uid}`}
                          type="button"
                          onClick={() => toggleRecipientSeat(occ.seatNum)}
                          title={`${occ.name} — مايك ${occ.seatNum}`}
                          className="relative shrink-0 flex flex-col items-center gap-0.5 cursor-pointer group"
                        >
                          <div
                            className={`relative w-10 h-10 rounded-full transition-all ${
                              isPicked
                                ? 'ring-2 ring-[#FFD700] scale-105 shadow-[0_0_12px_rgba(255,215,0,0.55)]'
                                : 'ring-1 ring-white/25 opacity-75 group-hover:opacity-100'
                            }`}
                          >
                            <AvatarCircle
                              src={occ.avatar}
                              alt={occ.name}
                              initials={(occ.name[0] || 'م').toUpperCase()}
                              sizeClass="w-full h-full"
                              ringClass="border-0"
                            />
                            <span className="absolute -bottom-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#160E2A] border border-[#FFD700]/70 text-[9px] font-black text-[#FFE066] flex items-center justify-center tabular-nums">
                              {occ.seatNum}
                            </span>
                            {isPicked && (
                              <span className="absolute -top-0.5 -left-0.5 w-4 h-4 rounded-full bg-[#FFD700] text-[#1A0826] flex items-center justify-center shadow">
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[9px] font-bold max-w-[44px] truncate ${
                              isPicked ? 'text-[#FFE066]' : 'text-white/70'
                            }`}
                          >
                            {occ.name}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setGiftTrayTab('default')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 whitespace-nowrap cursor-pointer border ${
                    giftTrayTab === 'default'
                      ? 'bg-[#D97706] border-[#FFD700] text-white'
                      : 'bg-white/5 border-white/10 text-purple-100/80'
                  }`}
                >
                  الأساسية
                </button>
                <button
                  type="button"
                  onClick={() => setGiftTrayTab('lucky_system')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold shrink-0 whitespace-nowrap cursor-pointer border flex items-center gap-1 ${
                    giftTrayTab === 'lucky_system'
                      ? 'bg-gradient-to-l from-[#FFD700] via-[#F59E0B] to-[#D97706] border-[#FEF08A] text-[#1A0826] shadow-[0_0_12px_rgba(255,215,0,0.4)]'
                      : 'bg-amber-500/15 border-[#FFD700]/45 text-[#FFE066]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    هدايا الحظ ({LUCKY_GIFTS_CATALOG.length + (storageGiftCategories.lucky?.length || 0)})
                  </span>
                </button>
                {WESSAL_GIFT_CATEGORIES.filter((cat) => cat.id !== 'lucky').map((cat) => {
                  const count =
                    cat.id === 'legendary'
                      ? storageLegendaryGifts.length
                      : storageGiftCategories[cat.id]?.length || 0;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setGiftTrayTab(cat.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 whitespace-nowrap cursor-pointer border ${
                        giftTrayTab === cat.id
                          ? 'bg-[#D97706] border-[#FFD700] text-white'
                          : 'bg-white/5 border-white/10 text-purple-100/80'
                      }`}
                    >
                      {count > 0 ? `${cat.label} (${count})` : cat.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => void loadStorageRoomGifts()}
                  aria-label="تحديث الهدايا"
                  className="w-8 h-8 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-amber-300 shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${storageGiftStatus === 'loading' ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Scrollable Gift Grid */}
            <div className="flex-1 overflow-y-auto royal-scroll px-4 py-3">
              {giftTrayTab === 'default' && (
                <div className="grid grid-cols-4 gap-2.5">
                  {GIFTS_CATALOG.map((gift) => {
                    const isSelected = selectedGift?.id === gift.id;
                    const payload: SelectableGift = {
                      id: gift.id,
                      name: gift.name,
                      categoryLabel: 'الأساسية',
                      unitPrice: gift.price,
                      kind: 'vector',
                    };
                    return (
                      <button
                        key={gift.id}
                        type="button"
                        onClick={() => setSelectedGift(payload)}
                        className={`rounded-2xl p-2.5 flex flex-col items-center gap-1.5 transition-all cursor-pointer border ${
                          isSelected
                            ? 'bg-amber-500/20 border-[#FFD700] ring-1 ring-[#FFD700]/60 shadow-[0_0_16px_rgba(255,215,0,0.3)]'
                            : 'bg-white/[0.06] hover:bg-purple-600/25 border-white/10'
                        }`}
                      >
                        <GiftVectorIcon giftId={gift.id} className="w-10 h-10" />
                        <span className="text-[11px] font-bold text-white truncate w-full text-center">
                          {gift.name}
                        </span>
                        <span className="text-[10px] font-bold text-amber-300 tabular-nums">
                          {gift.price.toLocaleString('en-US')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(giftTrayTab === 'lucky_system' || giftTrayTab === 'lucky') && (
                <div className="space-y-3">
                  {!luckyConfig.enabled && (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3 py-2 text-xs font-bold text-rose-200 text-center">
                      نظام هدايا الحظ متوقف مؤقتاً من قبل الإدارة
                    </div>
                  )}

                  {/* 8 Luxury Transparent Lucky Gift Icons (Zero White Box!) */}
                  <div className="grid grid-cols-4 gap-2.5">
                    {LUCKY_GIFTS_CATALOG.map((item) => {
                      const unitPrice = luckyConfig.prices[item.id] || item.defaultPrice;
                      const isSelected = selectedGift?.id === item.id;
                      const payload: SelectableGift = {
                        id: item.id,
                        name: item.nameAr,
                        categoryLabel: 'هدايا الحظ',
                        unitPrice,
                        kind: 'lucky',
                        luckyGiftId: item.id,
                      };
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedGift(payload)}
                          className={`rounded-2xl p-2 flex flex-col items-center gap-1 cursor-pointer transition-all border ${
                            isSelected
                              ? 'bg-amber-500/20 border-[#FFD700] ring-1 ring-[#FFD700]/70 shadow-[0_0_18px_rgba(255,215,0,0.38)] scale-[1.03]'
                              : 'bg-white/[0.04] hover:bg-purple-600/20 border-white/10 hover:border-[#FFD700]/45'
                          }`}
                        >
                          <div className="w-14 h-14 flex items-center justify-center">
                            <LuckyGiftArtwork giftId={item.id} className="w-13 h-13" alt={item.nameAr} />
                          </div>
                          <span className="text-[10px] font-bold text-white truncate w-full text-center">
                            {item.nameAr}
                          </span>
                          <span className="text-[10px] font-black text-[#FFE066] tabular-nums">
                            {unitPrice.toLocaleString('en-US')}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Any additional real Lucky Gifts uploaded in Firebase Storage */}
                  {(storageGiftCategories.lucky?.length || 0) > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] font-bold text-amber-200/80">هدايا حظ إضافية من المكتبة</p>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                        {(storageGiftCategories.lucky || []).map((item) => {
                          const label = item.displayNameAr || item.folderName || item.name.replace(/\.[^/.]+$/, '');
                          const payload: SelectableGift = {
                            id: item.fullPath,
                            name: label,
                            categoryLabel: 'هدايا الحظ',
                            unitPrice: 500,
                            kind: item.kind === 'video' ? 'video' : item.kind === 'svga' ? 'svga' : 'image',
                            url: item.url,
                            previewUrl: item.previewUrl,
                            audioUrl: item.audioUrl,
                          };
                          const isSelected = selectedGift?.id === payload.id;
                          return (
                            <button
                              key={item.fullPath}
                              type="button"
                              onClick={() => setSelectedGift(payload)}
                              className={`rounded-2xl p-2 flex flex-col items-center gap-1 cursor-pointer border transition-all ${
                                isSelected
                                  ? 'bg-amber-500/20 border-[#FFD700] ring-1 ring-[#FFD700]/60'
                                  : 'bg-white/[0.06] hover:bg-purple-600/25 border-white/10'
                              }`}
                            >
                              {item.previewUrl ? (
                                <img src={item.previewUrl} alt={label} referrerPolicy="no-referrer" className="w-12 h-12 object-contain rounded-xl" />
                              ) : item.kind === 'image' ? (
                                <img src={item.url} alt={label} referrerPolicy="no-referrer" className="w-12 h-12 object-contain rounded-xl" />
                              ) : item.kind === 'video' ? (
                                <GiftVideoThumbnail videoUrl={item.url} alt={label} className="w-12 h-12 object-contain rounded-xl" />
                              ) : (
                                <div className="w-12 h-12 flex items-center justify-center">
                                  <SvgaPlayer url={item.url} alt={label} className="w-full h-full" />
                                </div>
                              )}
                              <span className="text-[10px] font-bold text-white truncate w-full text-center">{label}</span>
                              <span className="text-[10px] text-amber-300 tabular-nums font-bold">500</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Real Winners Log from Firestore (Zero Fake Winners) */}
                  <div className="rounded-2xl bg-black/35 border border-[#FFD700]/25 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-[#FFE066] flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5" />
                        <span>أحدث الفائزين الحقيقيين</span>
                      </span>
                      <span className="text-[10px] text-white/55 tabular-nums">
                        {luckyWinners.length} فوز
                      </span>
                    </div>
                    {luckyWinners.length === 0 ? (
                      <p className="text-[11px] text-white/55 text-center py-2">
                        لا توجد عمليات فوز مسجلة بعد — كن أول من يفوز بهدايا الحظ!
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-28 overflow-y-auto royal-scroll">
                        {luckyWinners.slice(0, 8).map((w) => (
                          <div
                            key={w.drawId}
                            className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <AvatarCircle
                                src={w.senderAvatar}
                                alt={w.senderName}
                                initials={(w.senderName[0] || 'م').toUpperCase()}
                                sizeClass="w-6 h-6"
                                ringClass="border border-[#FFD700]/60"
                              />
                              <span className="font-bold text-white truncate">{w.senderName}</span>
                              <span className="text-purple-200/80 truncate">{w.giftName}</span>
                            </div>
                            <span className="font-black text-[#FFE066] tabular-nums shrink-0">
                              ×{w.multiplier} (+{w.prizeCoins.toLocaleString('en-US')})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {giftTrayTab === 'legendary' && (() => {
                if (storageGiftStatus === 'loading' && storageLegendaryGifts.length === 0) {
                  return (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 py-2">
                      {[1, 2, 3, 4].map((n) => (
                        <div key={n} className="h-24 rounded-2xl bg-white/5 animate-pulse" />
                      ))}
                    </div>
                  );
                }
                if (storageLegendaryGifts.length === 0) {
                  return (
                    <div className="text-center py-8 px-3 space-y-2.5">
                      <p className="text-xs text-purple-200/80">
                        {storageGiftStatus === 'unauthorized'
                          ? storageGiftError || 'يلزم تفعيل صلاحية القراءة لمجلد gifts/Légendaire في Firebase Storage لعرض الهدايا.'
                          : 'لا توجد هدايا أسطورية محمّلة حالياً من Firebase Storage.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadStorageRoomGifts()}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-amber-200 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        إعادة تحميل الهدايا
                      </button>
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                    {storageLegendaryGifts.map((item) => {
                      const matchedSpec =
                        item.legendarySpec ||
                        matchLegendaryGift(item.folderName || '') ||
                        matchLegendaryGift(item.name) ||
                        matchLegendaryGift(item.fullPath);
                      const label =
                        item.displayNameAr ||
                        matchedSpec?.arabicLabel ||
                        item.folderName ||
                        item.name.replace(/\.[^/.]+$/, '');
                      const unitPrice = matchedSpec?.defaultCoins || 35000;
                      const payload: SelectableGift = {
                        id: item.fullPath,
                        name: label,
                        categoryLabel: 'الأسطورية',
                        unitPrice,
                        kind: item.kind === 'video' ? 'video' : item.kind === 'svga' ? 'svga' : 'image',
                        url: item.url,
                        previewUrl: item.previewUrl,
                        audioUrl: item.audioUrl,
                      };
                      const isSelected = selectedGift?.id === payload.id;
                      return (
                        <button
                          key={item.fullPath}
                          type="button"
                          onClick={() => setSelectedGift(payload)}
                          className={`rounded-2xl p-2 flex flex-col items-center gap-1.5 cursor-pointer border transition-all ${
                            isSelected
                              ? 'bg-amber-500/20 border-[#FFD700] ring-1 ring-[#FFD700]/60 shadow-[0_0_16px_rgba(255,215,0,0.3)]'
                              : 'bg-white/[0.06] hover:bg-purple-600/25 border-[#FFD700]/25'
                          }`}
                        >
                          {item.previewUrl ? (
                            <img src={item.previewUrl} alt={label} referrerPolicy="no-referrer" className="w-13 h-13 object-contain rounded-xl" />
                          ) : item.kind === 'image' ? (
                            <img src={item.url} alt={label} referrerPolicy="no-referrer" className="w-13 h-13 object-contain rounded-xl" />
                          ) : item.kind === 'video' ? (
                            <GiftVideoThumbnail
                              videoUrl={item.url}
                              alt={label}
                              className="w-13 h-13 object-contain rounded-xl"
                            />
                          ) : (
                            <div className="w-13 h-13 flex items-center justify-center">
                              <SvgaPlayer url={item.url} alt={label} className="w-full h-full" />
                            </div>
                          )}
                          <span className="text-[10px] font-bold text-white truncate w-full text-center">
                            {label}
                          </span>
                          <span className="text-[10px] text-amber-300 tabular-nums font-bold">
                            {unitPrice.toLocaleString('en-US')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {giftTrayTab !== 'default' && giftTrayTab !== 'lucky_system' && giftTrayTab !== 'lucky' && giftTrayTab !== 'legendary' && (() => {
                const items = storageGiftCategories[giftTrayTab] || [];
                const catMeta = WESSAL_GIFT_CATEGORIES.find((c) => c.id === giftTrayTab);
                if (storageGiftStatus === 'loading' && items.length === 0) {
                  return (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 py-2">
                      {[1, 2, 3, 4].map((n) => (
                        <div key={n} className="h-24 rounded-2xl bg-white/5 animate-pulse" />
                      ))}
                    </div>
                  );
                }
                if (items.length === 0) {
                  return (
                    <div className="text-center py-8 px-3 space-y-2.5">
                      <p className="text-xs text-purple-200/80">
                        {storageGiftStatus === 'unauthorized'
                          ? storageGiftError ||
                            `قراءة هدايا قسم «${catMeta?.label || ''}» تتطلب صلاحية القراءة في قواعد Storage.`
                          : `لا توجد هدايا مرفوعة في قسم «${catMeta?.label || ''}» حالياً.`}
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadStorageRoomGifts()}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-amber-200 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        إعادة تحميل الهدايا
                      </button>
                    </div>
                  );
                }
                const defaultPrice = giftTrayTab === 'countries' ? 1000 : giftTrayTab === 'girls' || giftTrayTab === 'love' ? 1500 : 500;
                return (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                    {items.map((item) => {
                      const label = item.displayNameAr || item.folderName || item.name.replace(/\.[^/.]+$/, '');
                      const payload: SelectableGift = {
                        id: item.fullPath,
                        name: label,
                        categoryLabel: catMeta?.label || '',
                        unitPrice: defaultPrice,
                        kind: item.kind === 'video' ? 'video' : item.kind === 'svga' ? 'svga' : 'image',
                        url: item.url,
                        previewUrl: item.previewUrl,
                        audioUrl: item.audioUrl,
                      };
                      const isSelected = selectedGift?.id === payload.id;
                      return (
                        <button
                          key={item.fullPath}
                          type="button"
                          onClick={() => setSelectedGift(payload)}
                          className={`rounded-2xl p-2 flex flex-col items-center gap-1.5 cursor-pointer border transition-all ${
                            isSelected
                              ? 'bg-amber-500/20 border-[#FFD700] ring-1 ring-[#FFD700]/60 shadow-[0_0_16px_rgba(255,215,0,0.3)]'
                              : 'bg-white/[0.06] border-white/10 hover:border-[#FFD700]/50'
                          }`}
                        >
                          {item.previewUrl ? (
                            <img src={item.previewUrl} alt={label} referrerPolicy="no-referrer" className="w-13 h-13 object-contain rounded-xl" />
                          ) : item.kind === 'image' ? (
                            <img src={item.url} alt={label} referrerPolicy="no-referrer" className="w-13 h-13 object-contain rounded-xl" />
                          ) : item.kind === 'video' ? (
                            <GiftVideoThumbnail videoUrl={item.url} alt={label} className="w-13 h-13 object-contain rounded-xl" />
                          ) : (
                            <div className="w-13 h-13 flex items-center justify-center">
                              <SvgaPlayer url={item.url} alt={label} className="w-full h-full" />
                            </div>
                          )}
                          <span className="text-[10px] font-bold text-white truncate w-full text-center">
                            {label}
                          </span>
                          <span className="text-[9px] text-amber-300 tabular-nums font-bold">
                            {defaultPrice.toLocaleString('en-US')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Sticky Send Bar inside Gift Tray */}
            <div className="shrink-0 px-4 py-3 bg-[#100921] border-t border-[#FFD700]/30">
              {selectedGift ? (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {selectedGift.kind === 'lucky' ? (
                      <div className="w-10 h-10 flex items-center justify-center shrink-0">
                        <LuckyGiftArtwork giftId={selectedGift.id} className="w-10 h-10" alt={selectedGift.name} />
                      </div>
                    ) : selectedGift.kind === 'video' && selectedGift.url ? (
                      <GiftVideoThumbnail
                        videoUrl={selectedGift.url}
                        alt={selectedGift.name}
                        fallbackImageUrl={selectedGift.previewUrl}
                        className="w-10 h-10 object-contain rounded-lg bg-white/5 p-0.5 shrink-0"
                      />
                    ) : selectedGift.previewUrl ? (
                      <img src={selectedGift.previewUrl} alt={selectedGift.name} referrerPolicy="no-referrer" className="w-10 h-10 object-contain rounded-lg bg-white/5 p-0.5 shrink-0" />
                    ) : selectedGift.kind === 'image' && selectedGift.url ? (
                      <img src={selectedGift.url} alt={selectedGift.name} referrerPolicy="no-referrer" className="w-10 h-10 object-contain rounded-lg bg-white/5 p-0.5 shrink-0" />
                    ) : selectedGift.kind === 'svga' && selectedGift.url ? (
                      <div className="w-10 h-10 shrink-0 rounded-lg bg-white/5 p-0.5">
                        <SvgaPlayer url={selectedGift.url} alt={selectedGift.name} className="w-full h-full" />
                      </div>
                    ) : (
                      <GiftVectorIcon giftId={selectedGift.id} className="w-9 h-9 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white truncate">{selectedGift.name}</p>
                      {(() => {
                        const mult = Math.max(1, selectedRecipientsList.length);
                        const liveUnitPrice =
                          selectedGift.kind === 'lucky' && selectedGift.luckyGiftId
                            ? luckyConfig.prices[selectedGift.luckyGiftId] || selectedGift.unitPrice
                            : selectedGift.unitPrice;
                        const total = liveUnitPrice * giftQty * mult;
                        return (
                          <p
                            className={`text-[11px] font-bold tabular-nums ${
                              coins < total ? 'text-rose-400' : 'text-amber-300'
                            }`}
                          >
                            {total.toLocaleString('en-US')} كونز
                            {selectedRecipientsList.length > 1 && (
                              <span className="text-white/55 mr-1">({selectedRecipientsList.length} مقاعد)</span>
                            )}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Quantity Pills */}
                  <div className="flex items-center gap-1 shrink-0">
                    {([1, 5, 10] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setGiftQty(q)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-extrabold tabular-nums border cursor-pointer ${
                          giftQty === q
                            ? 'bg-purple-600 border-purple-300 text-white'
                            : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                        }`}
                      >
                        ×{q}
                      </button>
                    ))}
                  </div>

                  {/* Optional Inline Preview */}
                  {selectedGift.url && selectedGift.kind !== 'vector' && selectedGift.kind !== 'lucky' && (
                    <button
                      type="button"
                      onClick={() => handlePreviewGiftInRoom(selectedGift)}
                      title="معاينة في الغرفة"
                      aria-label="معاينة الهدية"
                      className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-purple-100 shrink-0 cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}

                  {/* Primary SEND Button */}
                  {(() => {
                    const liveUnitPrice =
                      selectedGift.kind === 'lucky' && selectedGift.luckyGiftId
                        ? luckyConfig.prices[selectedGift.luckyGiftId] || selectedGift.unitPrice
                        : selectedGift.unitPrice;
                    const total =
                      liveUnitPrice * giftQty * Math.max(1, selectedRecipientsList.length);
                    const noTarget = selectedRecipientsList.length === 0;
                    return (
                      <button
                        type="button"
                        disabled={sendingGift || noTarget}
                        onClick={() => void executeSendSelectedGift(selectedGift, giftQty)}
                        className={`h-9 px-4 rounded-full text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                          sendingGift
                            ? 'bg-amber-600/60 text-white/80 cursor-wait'
                            : coins < total
                              ? 'bg-rose-600/80 hover:bg-rose-600 text-white'
                              : 'bg-gradient-to-l from-[#F59E0B] via-[#D97706] to-[#B45309] border border-[#FEF08A]/70 text-white shadow-[0_0_16px_rgba(245,158,11,0.45)] hover:brightness-110'
                        }`}
                      >
                        {sendingGift ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        <span>إرسال</span>
                      </button>
                    );
                  })()}
                </div>
              ) : (
                <p className="text-center text-xs text-purple-200/75 py-1">
                  اختر مستلم المايك والهدية بالأعلى ثم اضغط <span className="text-[#FFE066] font-extrabold">إرسال</span>
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Room Background Sheet (assets/room_backgrounds from wisallive-ee1d3 Storage) */}
      {showRoomBgSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowRoomBgSheet(false)}
        >
          <div
            className="w-full max-w-lg max-h-[80vh] overflow-y-auto rounded-t-3xl bg-[#191130] border-t border-[#FFD700]/40 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-extrabold text-white">خلفية الروم (assets/room_backgrounds)</h2>
                <p className="text-[11px] text-purple-200/70">قراءة مباشرة من Storage في wisallive-ee1d3</p>
              </div>
              <button
                type="button"
                onClick={() => void loadStorageRoomBgs()}
                className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-amber-300 cursor-pointer"
                aria-label="تحديث الخلفيات"
              >
                <RefreshCw className={`w-4 h-4 ${roomBgStatus === 'loading' ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {roomBgStatus === 'unauthorized' && (
              <p className="text-xs text-amber-200 mb-3">
                يلزم تسجيل الدخول لقراءة الخلفيات الفعلية من assets/room_backgrounds.
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { name: 'المسرح البنفسجي', url: APP_IMAGES.voiceRoomStage, id: 'default-stage' },
                { name: 'غرفة الأصدقاء', url: APP_IMAGES.roomFriends, id: 'default-friends' },
                { name: 'مجلس النسر', url: APP_IMAGES.eaglePurpleBg, id: 'default-eagle' },
                ...roomBgItems.map((i) => ({ name: i.name, url: i.url, id: i.fullPath })),
              ].map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() => {
                    onUpdateRoom({ roomCover: bg.url });
                    setShowRoomBgSheet(false);
                    onToast(`تم تغيير خلفية الروم إلى ${bg.name}`);
                  }}
                  className="overflow-hidden rounded-xl border border-white/15 hover:border-[#FFD700] text-right cursor-pointer"
                >
                  <div className="aspect-video bg-black/40">
                    <img src={bg.url} alt={bg.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  </div>
                  <p className="p-2 text-[11px] font-bold text-white truncate">{bg.name}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Reactions Picker (No Emojis!) */}
      {showReactionTray && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center"
          onClick={() => setShowReactionTray(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-[#1A1033] border-t border-purple-300/25 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-white mb-4">تفاعلات فورية على المايك</h3>
            <div className="grid grid-cols-6 gap-3 place-items-center">
              {REACTIONS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => handleTriggerReaction(kind)}
                  className="p-2 rounded-2xl hover:bg-white/10 transition-transform hover:scale-110 cursor-pointer"
                >
                  <ReactionVectorIcon kind={kind} className="w-11 h-11" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Music Sheet */}
      {showMusicSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowMusicSheet(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-[#121126] border border-white/15 p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <Music className="w-12 h-12 text-purple-300 mx-auto mb-3" />
            <h3 className="text-lg font-extrabold text-white mb-1">الموسيقى</h3>
            <p className="text-sm text-white/55 mb-6">لا توجد بيانات صوتية مضافة حاليًا</p>
            <button
              type="button"
              onClick={() => {
                setShowMusicSheet(false);
                onToast('سيتم تفعيل مكتبة الموسيقى عند رفع الملفات');
              }}
              className="w-full h-11 rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-white text-sm font-bold cursor-pointer"
            >
              إضافة موسيقى
            </button>
          </div>
        </div>
      )}

      {/* Share Sheet */}
      {showShareSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowShareSheet(false)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-white text-slate-900 p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold mb-4">مشاركة مع</h3>
            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => {
                  setShowShareSheet(false);
                  onToast('تم إرسال دعوة الغرفة إلى أصدقائك');
                }}
                className="flex flex-col items-center gap-2 p-3 rounded-2xl hover:bg-slate-100 cursor-pointer"
              >
                <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center text-amber-600">
                  <Share2 className="w-6 h-6" />
                </div>
                <span className="text-sm font-bold">أصدقائي</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`لمتنا — غرفة ${roomState.roomName} ID:${profile.accountId || ''}`);
                  setShowShareSheet(false);
                  onToast('تم نسخ رابط الغرفة');
                }}
                className="flex flex-col items-center gap-2 p-3 rounded-2xl hover:bg-slate-100 cursor-pointer"
              >
                <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-700">
                  <LayoutGrid className="w-6 h-6" />
                </div>
                <span className="text-sm font-bold">آخرون</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Room Settings Sub-Pages */}
      {roomSubPage && (
        <div className="fixed inset-0 z-50 bg-[#0A0A1A] flex flex-col">
          <header className="max-w-2xl w-full mx-auto px-4 h-16 flex items-center justify-between border-b border-white/10">
            <button
              type="button"
              onClick={() => setRoomSubPage(roomSubPage === 'menu' ? null : 'menu')}
              className="w-11 h-11 rounded-full hover:bg-white/10 flex items-center justify-center text-white cursor-pointer"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
            <h2 className="text-lg font-extrabold text-white">
              {roomSubPage === 'menu'
                ? 'اعدادات الغرفة'
                : roomSubPage === 'name'
                ? 'اسم الغرفة'
                : roomSubPage === 'topic'
                ? 'موضوع الغرفة'
                : roomSubPage === 'admins'
                ? 'الإدارة'
                : roomSubPage === 'logs'
                ? 'سجل عمليات الغرفة'
                : 'المستخدمون المحظورون'}
            </h2>
            <button
              type="button"
              onClick={() => setRoomSubPage(null)}
              className="w-11 h-11 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto max-w-2xl w-full mx-auto px-4 py-6">
            {roomSubPage === 'menu' && (
              <div className="divide-y divide-white/[0.08]">
                <button
                  type="button"
                  onClick={() => roomCoverInputRef.current?.click()}
                  className="w-full py-4 flex items-center justify-between gap-4 hover:bg-white/[0.03] cursor-pointer"
                >
                  <span className="text-base font-semibold text-white">الصورة للغرفة</span>
                  <div className="flex items-center gap-2.5 text-white/60 text-sm">
                    <AvatarCircle
                      src={roomState.roomCover || APP_IMAGES.roomFriends}
                      alt={roomState.roomName}
                      sizeClass="w-9 h-9"
                      ringClass="border border-[#FFD700]/50"
                    />
                    <span className="text-xs text-[#FDE68A]/85 hidden sm:inline">تغيير من المعرض</span>
                    <Camera className="w-4 h-4 text-[#FFD700]" />
                    <ChevronLeft className="w-4 h-4" />
                  </div>
                </button>
                {[
                  { label: 'اسم الغرفة', val: roomState.roomName, action: () => setRoomSubPage('name') },
                  { label: 'العلامات / الوسم', val: roomState.roomTag, action: () => onUpdateRoom({ roomTag: roomState.roomTag === 'Party' ? 'Chat' : 'Party' }) },
                  { label: 'الموضوع', val: roomState.roomTopic, action: () => setRoomSubPage('topic') },
                  { label: 'الإدارة', val: `${roomState.admins.length}`, action: () => setRoomSubPage('admins') },
                  { label: 'سجل عمليات الغرفة', val: '', action: () => setRoomSubPage('logs') },
                  { label: 'المستخدمون المحظورون في الغرفة', val: `${roomState.bannedUsers.length}`, action: () => setRoomSubPage('banned') },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.action}
                    className="w-full py-4 flex items-center justify-between gap-4 hover:bg-white/[0.03] cursor-pointer"
                  >
                    <span className="text-base font-semibold text-white">{item.label}</span>
                    <div className="flex items-center gap-2 text-white/60 text-sm">
                      <span className="truncate max-w-[140px]">{item.val}</span>
                      <ChevronLeft className="w-4 h-4" />
                    </div>
                  </button>
                ))}
                <div className="py-4 flex items-center justify-between">
                  <span className="text-base font-semibold text-white">تأثير هدية الغرفة</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={roomState.giftEffects}
                    onClick={() => onUpdateRoom({ giftEffects: !roomState.giftEffects })}
                    className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer ${
                      roomState.giftEffects ? 'bg-[#9333EA]' : 'bg-white/20'
                    }`}
                  >
                    <span className={`absolute top-1 w-5 h-5 rounded-full bg-white ${roomState.giftEffects ? 'left-1' : 'right-1'}`} />
                  </button>
                </div>
              </div>
            )}

            {roomSubPage === 'name' && (
              <div className="space-y-4">
                <input
                  type="text"
                  maxLength={32}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full h-12 rounded-xl bg-white/10 border border-white/15 px-4 text-white focus:outline-none focus:border-purple-400"
                />
                <p className="text-xs text-white/50">لا يزيد عن 32 حرفًا</p>
                <button
                  type="button"
                  onClick={() => {
                    if (nameDraft.trim()) {
                      onUpdateRoom({ roomName: nameDraft.trim() });
                      onAddLog(`تعديل اسم الغرفة إلى ${nameDraft.trim()}`);
                      setRoomSubPage('menu');
                      onToast('تم حفظ اسم الغرفة');
                    }
                  }}
                  className="w-full h-12 rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] font-bold text-white cursor-pointer"
                >
                  حفظ
                </button>
              </div>
            )}

            {roomSubPage === 'topic' && (
              <div className="space-y-4">
                <input
                  type="text"
                  maxLength={15}
                  value={topicDraft}
                  onChange={(e) => setTopicDraft(e.target.value)}
                  placeholder="يرجى تعيين موضوع الغرفة"
                  className="w-full h-12 rounded-xl bg-white/10 border border-white/15 px-4 text-white focus:outline-none focus:border-purple-400"
                />
                <textarea
                  rows={4}
                  maxLength={300}
                  value={topicDescDraft}
                  onChange={(e) => setTopicDescDraft(e.target.value)}
                  placeholder="يرجى ملء وصف الموضوع"
                  className="w-full rounded-xl bg-white/10 border border-white/15 p-4 text-white focus:outline-none focus:border-purple-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    onUpdateRoom({ roomTopic: topicDraft.trim(), roomTopicDesc: topicDescDraft.trim() });
                    onAddLog('تحديث موضوع الغرفة');
                    setRoomSubPage('menu');
                    onToast('تم حفظ الموضوع');
                  }}
                  className="w-full h-12 rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] font-bold text-white cursor-pointer"
                >
                  حفظ
                </button>
              </div>
            )}

            {roomSubPage === 'admins' && (
              <div className="space-y-3">
                {roomState.admins.map((adm) => (
                  <div key={adm.id} className="rounded-2xl bg-white/[0.05] p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <AvatarCircle alt={adm.name} initials={adm.initials} hue={adm.hue} sizeClass="w-12 h-12" />
                      <div>
                        <p className="font-bold text-white">{adm.name}</p>
                        <p className="text-xs text-white/55 tabular-nums">ID:{adm.id} · {adm.role}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToast(`تم تعديل صلاحيات ${adm.name}`)}
                      className="px-4 py-1.5 rounded-full bg-purple-600 text-xs font-bold text-white cursor-pointer"
                    >
                      تحرير
                    </button>
                  </div>
                ))}
              </div>
            )}

            {roomSubPage === 'logs' && (
              <div className="space-y-3">
                {roomState.logs.map((log) => (
                  <div key={log.id} className="rounded-2xl bg-white/[0.05] p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <History className="w-5 h-5 text-purple-300 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{log.user}</p>
                        <p className="text-xs text-white/70">{log.action}</p>
                      </div>
                    </div>
                    <span className="text-[11px] text-white/50 tabular-nums shrink-0">{log.time}</span>
                  </div>
                ))}
              </div>
            )}

            {roomSubPage === 'banned' && (
              <div className="space-y-3">
                {roomState.bannedUsers.length === 0 ? (
                  <p className="py-12 text-center text-white/50">لا يوجد مستخدمون محظورون</p>
                ) : (
                  roomState.bannedUsers.map((u) => (
                    <div key={u.id} className="rounded-2xl bg-white/[0.05] p-4 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <UserX className="w-5 h-5 text-rose-300" />
                        <div>
                          <p className="font-bold text-white">{u.name}</p>
                          <p className="text-xs text-white/50 tabular-nums">ID:{u.id}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateRoom({ bannedUsers: roomState.bannedUsers.filter((b) => b.id !== u.id) });
                          onToast(`تمت إزالة ${u.name} من المحظورين`);
                        }}
                        className="px-4 py-1.5 rounded-full bg-purple-600 text-xs font-bold text-white cursor-pointer"
                      >
                        إزالة
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {/* Mini User Profile Bottom Sheet (Exact Video 4 Overlay Card!) */}
      {miniProfileUser && (() => {
        const latestUser = users.find((u) => u.id === miniProfileUser.id) ?? miniProfileUser;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end justify-center"
            onClick={() => setMiniProfileUser(null)}
          >
            <div
              className="relative w-full max-w-md rounded-t-3xl bg-gradient-to-b from-[#2A0E4D] via-[#1B0833] to-[#120424] border-t border-purple-300/40 overflow-hidden shadow-2xl pb-6"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Eagle decorative header backdrop */}
              <div className="relative h-16 overflow-hidden">
                <RoyalImage
                  src={APP_IMAGES.eaglePurpleBg}
                  alt="خلفية بطاقة المستخدم"
                  className="w-full h-full object-cover opacity-55"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-black/25 to-[#2A0E4D]" />
                <button
                  type="button"
                  onClick={() => {
                    setMiniProfileUser(null);
                    onOpenUserProfile?.(latestUser);
                  }}
                  aria-label="خيارات المستخدم"
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/40 flex items-center justify-center text-white/85 cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>

              {/* Avatar & Identity (Tap to expand to Full Profile) */}
              <div className="px-5 -mt-10 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMiniProfileUser(null);
                    onOpenUserProfile?.(latestUser);
                  }}
                  className="group mx-auto block cursor-pointer"
                >
                  <div className="p-1 rounded-full bg-gradient-to-b from-[#FFF3B0] via-[#FFD700] to-[#9333EA] shadow-[0_0_24px_rgba(168,85,247,0.65)] inline-block">
                    <AvatarCircle
                      src={latestUser.avatarSrc}
                      alt={latestUser.name}
                      initials={latestUser.initials}
                      hue={latestUser.hue}
                      sizeClass="w-20 h-20"
                      ringClass="border-2 border-white/80"
                    />
                  </div>
                  <div className="flex items-center justify-center gap-2 mt-2.5">
                    <span
                      className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold text-white ${
                        latestUser.gender === 'female' ? 'bg-pink-500' : 'bg-blue-600'
                      }`}
                    >
                      {latestUser.gender === 'female' ? '♀' : '♂'} {latestUser.age}
                    </span>
                    <CountryFlag code={latestUser.country} className="w-5 h-3.5" />
                    <span className="text-lg font-extrabold text-white group-hover:text-[#FFE066] transition-colors">
                      {latestUser.name}
                    </span>
                  </div>
                </button>

                <div className="flex items-center justify-center gap-2 mt-2 flex-wrap">
                  <CharmMiniBadge level={latestUser.charmLevel} />
                  <WealthMiniBadge level={latestUser.wealthLevel} />
                  <button
                    type="button"
                    onClick={() => {
                      const shownId = latestUser.accountId || '';
                      if (!shownId) return;
                      navigator.clipboard?.writeText(shownId).catch(() => {});
                      onToast(`تم نسخ ID:${shownId}`);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-white/80 hover:text-[#FFD700] tabular-nums cursor-pointer"
                  >
                    <span dir="ltr">ID:{latestUser.accountId || '—'}</span>
                    <Copy className="w-3 h-3" />
                  </button>
                </div>

                {latestUser.isHost && (
                  <div className="flex justify-center mt-2">
                    <HostGoldBadge />
                  </div>
                )}

                {/* Send Gift CTA */}
                <button
                  type="button"
                  onClick={() => {
                    const userSeat = occupiedMicRecipients.find((r) => r.uid === latestUser.id);
                    if (userSeat) {
                      setSelectedRecipientSeats([userSeat.seatNum]);
                    }
                    setMiniProfileUser(null);
                    setShowGiftTray(true);
                  }}
                  className="w-full h-11 mt-5 rounded-full bg-gradient-to-l from-[#A855F7] via-[#7E22CE] to-[#6D28D9] border border-purple-200/40 text-white font-extrabold text-sm shadow-lg hover:brightness-110 cursor-pointer"
                >
                  أرسل هديتك الآن
                </button>

                {/* Bottom 3 Action Icons */}
                <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setMiniProfileUser(null);
                      onOpenChat?.(latestUser);
                    }}
                    className="flex flex-col items-center gap-1.5 text-white/90 hover:text-sky-300 cursor-pointer"
                  >
                    <MessageCircle className="w-5 h-5" />
                    <span className="text-xs font-bold">رسالة</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFollow?.(latestUser.id)}
                    className="flex flex-col items-center gap-1.5 text-white/90 hover:text-rose-300 cursor-pointer"
                  >
                    <Heart
                      className={`w-5 h-5 ${
                        latestUser.isFollowing ? 'text-rose-500 fill-rose-500' : ''
                      }`}
                    />
                    <span className="text-xs font-bold">
                      {latestUser.isFollowing ? 'التتبع' : 'متابعة'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setInputText((prev) => `${prev ? `${prev} ` : ''}@${latestUser.name} `);
                      setMiniProfileUser(null);
                    }}
                    className="flex flex-col items-center gap-1.5 text-white/90 hover:text-amber-300 cursor-pointer"
                  >
                    <AtSign className="w-5 h-5" />
                    <span className="text-xs font-bold">علامات</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
