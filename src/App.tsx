import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { linkWithPopup, onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import {
  Home,
  Wallet,
  Settings,
  Sparkles,
  Coins,
  ShieldCheck,
  LogOut,
  Ban,
} from 'lucide-react';
import { INITIAL_STATE } from './data/assets';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  computeDiamondExchangeQuote,
  ensureUserWalletDoc,
  exchangeDiamondsInFirestore,
  isLegacySyntheticEmail,
  isUnverifiedOwnerEmail,
  isUserAdminEmail,
  resolveDisplayEmail,
  spendCoinsForGiftInFirestore,
  subscribeUserWallet,
  type DiamondExchangeMode,
  type FirestoreUserWallet,
} from './lib/walletFirestore';
import {
  blockUserInFirestore,
  checkIsDelegatedAdmin,
  createRealRoom,
  mapPublicProfileToSocialUser,
  mapVoiceRoomDocToSummary,
  subscribeAgencyConfig,
  subscribePublicProfiles,
  subscribeRooms,
  subscribeUserRelations,
  toggleFollowInFirestore,
  unblockUserInFirestore,
  updateOwnProfileInFirestore,
  updateRoomSettingsInFirestore,
  type PublicProfileDoc,
  type VoiceRoomDoc,
} from './lib/appFirestore';
import {
  executeCoinToVipConversion,
  executeVipMaintenance,
  executeVipUpgrade,
  getRemainingDays,
} from './utils/vipEngine';
import type {
  AppState,
  CountryCode,
  NavTab,
  RoomSettingsState,
  RoomSummary,
  ScreenRoute,
  SocialUser,
  UserProfile,
  VipLevelNumber,
  VipPrivacySettings,
} from './types/app';
import { BottomNavRoyalIcon, VipMiniBadge } from './components/LuxuryAssets';
import { ToastBanner } from './components/Toast';
import { AuthScreen } from './screens/AuthScreen';
import { OwnerAdminScreen } from './screens/OwnerAdminScreen';
import { OwnerManagementPanel } from './screens/OwnerManagementPanel';
import { ProfileHubScreen } from './screens/ProfileHubScreen';
import { LevelsScreen } from './screens/LevelsScreen';
import { PublicProfileScreen } from './screens/PublicProfileScreen';
import { EditProfileScreen } from './screens/EditProfileScreen';
import { WalletScreen } from './screens/WalletScreen';
import { DiscoveryScreen } from './screens/DiscoveryScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';
import { SvipClubScreen } from './screens/SvipClubScreen';
import { VipCenterScreen } from './screens/VipCenterScreen';
import { RechargeAgencyScreen } from './screens/RechargeAgencyScreen';
import { RechargeAgencyAdminScreen } from './screens/RechargeAgencyAdminScreen';
import { fetchAgencyStatus, syncUnifiedWalletSpend } from './utils/rechargeAgencyApi';
import { generateRequestId } from './utils/rechargeAgencyMath';
import {
  getEquippedStoreLoadout,
  type EquippedStoreLoadout,
} from './utils/storeInventory';
import { VoiceRoomScreen } from './screens/VoiceRoomScreen';
import {
  DirectChatScreen,
  MessagesScreen,
  SystemChatScreen,
} from './screens/MessagesScreen';
import {
  AgencyScreen,
  BlacklistScreen,
  LanguageScreen,
  MedalsScreen,
  MyEventsScreen,
  SearchScreen,
  SettingsScreen,
  ShopScreen,
  UserListScreen,
  VipSettingsScreen,
} from './screens/VipSettingsScreens';

const ROOM_SETTINGS_STORAGE_KEY = 'lamtna_room_settings_v1';
const VALID_MIC_LAYOUTS = new Set<number>([5, 9, 10, 15, 17, 20, 24, 30]);

type PersistedRoomPrefs = Partial<
  Pick<
    RoomSettingsState,
    | 'micLayout'
    | 'micAppearance'
    | 'roomCover'
    | 'roomName'
    | 'roomTopic'
    | 'roomTopicDesc'
    | 'roomTag'
    | 'isLocked'
    | 'lockPin'
    | 'giftEffects'
    | 'giftSounds'
    | 'textChatEnabled'
    | 'publicScreenFloating'
  >
>;

function readAllSavedRoomPrefs(): Record<string, PersistedRoomPrefs> {
  try {
    const raw = window.localStorage.getItem(ROOM_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PersistedRoomPrefs>) : {};
  } catch {
    return {};
  }
}

function writeSavedRoomPrefs(roomId: string, patch: PersistedRoomPrefs): void {
  try {
    const all = readAllSavedRoomPrefs();
    all[roomId] = { ...(all[roomId] || {}), ...patch };
    window.localStorage.setItem(ROOM_SETTINGS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [state, setState] = useState<AppState>(() => {
    const allPrefs = typeof window !== 'undefined' ? readAllSavedRoomPrefs() : {};
    const lastDefault = allPrefs.__default__;
    if (!lastDefault) return INITIAL_STATE;
    return {
      ...INITIAL_STATE,
      roomState: {
        ...INITIAL_STATE.roomState,
        ...lastDefault,
      },
    };
  });
  const [history, setHistory] = useState<ScreenRoute[]>([{ name: 'tabs', tab: 'profile' }]);
  const [toast, setToast] = useState<string | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firestoreWallet, setFirestoreWallet] = useState<FirestoreUserWallet | null>(null);
  const [isDelegatedAdmin, setIsDelegatedAdmin] = useState(false);

  const [liveRooms, setLiveRooms] = useState<VoiceRoomDoc[]>([]);
  const [publicProfiles, setPublicProfiles] = useState<PublicProfileDoc[]>([]);
  const [followIds, setFollowIds] = useState<string[]>([]);
  const [blockDocs, setBlockDocs] = useState<
    { targetUid: string; displayName: string; country?: string }[]
  >([]);
  const [equippedLoadout, setEquippedLoadout] = useState<EquippedStoreLoadout>({
    frame: null,
    entry: null,
    wave: null,
  });

  const currentRoute = history[history.length - 1];
  const isOwnerEmail = isUserAdminEmail(firebaseUser, firestoreWallet);
  const isOwnerOrAdmin = isOwnerEmail || isDelegatedAdmin;
  const displayUserEmail = resolveDisplayEmail(firebaseUser, firestoreWallet);
  const isLegacySession = isLegacySyntheticEmail(firebaseUser?.email);
  const needsOwnerEmailVerification = !isOwnerEmail && isUnverifiedOwnerEmail(firebaseUser);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2600);
  }, []);

  // Auth Readiness Gate
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        testFirestoreConnection();
        try {
          await ensureUserWalletDoc(user);
        } catch (e) {
          console.error('Failed to sync account doc:', e);
        }
        const delegated = await checkIsDelegatedAdmin(user.uid);
        setIsDelegatedAdmin(delegated);
        setEquippedLoadout(getEquippedStoreLoadout(user.uid));
      } else {
        setFirestoreWallet(null);
        setIsDelegatedAdmin(false);
        setEquippedLoadout({ frame: null, entry: null, wave: null });
        setLiveRooms([]);
        setPublicProfiles([]);
        setFollowIds([]);
        setBlockDocs([]);
        setState(INITIAL_STATE);
        setHistory([{ name: 'tabs', tab: 'profile' }]);
      }
    });
    return unsubAuth;
  }, []);

  // Live Firestore subscriptions for authenticated user
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;

    const unsubWallet = subscribeUserWallet(uid, (wallet) => {
      setFirestoreWallet(wallet);
      if (wallet) {
        setState((prev) => ({
          ...prev,
          coins: wallet.coins,
          diamonds: wallet.diamonds,
          vipSystem: {
            ...prev.vipSystem,
            vipPoints: wallet.vipPoints,
            currentTier: wallet.vipTier,
          },
          profile: {
            ...prev.profile,
            id: uid,
            accountId: wallet.accountId || prev.profile.accountId,
            name: wallet.displayName || prev.profile.name,
            country: (wallet.country as CountryCode) || prev.profile.country,
            bio: wallet.bio ?? prev.profile.bio,
            avatar: firebaseUser.photoURL || prev.profile.avatar,
            vipTier: wallet.vipTier,
          },
        }));
      }
    });

    const unsubRooms = subscribeRooms(setLiveRooms);
    const unsubProfiles = subscribePublicProfiles(setPublicProfiles);
    const unsubFollows = subscribeUserRelations(uid, 'follows', (items) => {
      setFollowIds(items.map((i) => i.targetUid));
    });
    const unsubBlocks = subscribeUserRelations(uid, 'blocks', setBlockDocs);
    const unsubAgency = subscribeAgencyConfig((cfg) => {
      if (!cfg) return;
      setState((prev) => ({
        ...prev,
        profile: {
          ...prev.profile,
          agencyName: cfg.agencyName || '',
          agencyId: cfg.agencyId || '',
        },
      }));
    });

    return () => {
      unsubWallet();
      unsubRooms();
      unsubProfiles();
      unsubFollows();
      unsubBlocks();
      unsubAgency();
    };
  }, [firebaseUser]);

  // Derived real rooms & social users from Firestore
  const mappedRooms: RoomSummary[] = useMemo(
    () => liveRooms.map((r, i) => mapVoiceRoomDocToSummary(r, i)),
    [liveRooms]
  );

  const followSet = useMemo(() => new Set(followIds), [followIds]);

  const directoryUsers: SocialUser[] = useMemo(
    () =>
      publicProfiles
        .filter((p) => p.uid !== firebaseUser?.uid)
        .map((p) => mapPublicProfileToSocialUser(p, followSet)),
    [publicProfiles, followSet, firebaseUser]
  );

  const followingUsers = useMemo(
    () => directoryUsers.filter((u) => followSet.has(u.id)),
    [directoryUsers, followSet]
  );

  const blacklistUsers: SocialUser[] = useMemo(
    () =>
      blockDocs.map((b) => ({
        id: b.targetUid,
        name: b.displayName,
        bio: '',
        gender: 'male',
        age: 0,
        country: (b.country as CountryCode) || 'DZ',
        charmLevel: 1,
        wealthLevel: 1,
        initials: (b.displayName[0] || 'م').toUpperCase(),
        hue: 'from-slate-600 to-slate-900',
      })),
    [blockDocs]
  );

  const liveProfile: UserProfile = useMemo(
    () => ({
      ...state.profile,
      followingCount: followingUsers.length,
    }),
    [state.profile, followingUsers.length]
  );

  const syncAgencyWallet = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const res = await fetchAgencyStatus(firebaseUser.uid);
      if (res.agency) {
        setState((prev) =>
          prev.coins === res.agency!.coinBalance
            ? prev
            : { ...prev, coins: res.agency!.coinBalance }
        );
      }
    } catch {
      // Server temporarily unreachable
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (firebaseUser) syncAgencyWallet();
  }, [firebaseUser, syncAgencyWallet]);

  const handleSyncCoinsFromAgency = useCallback((balance: number) => {
    setState((prev) => (prev.coins === balance ? prev : { ...prev, coins: balance }));
  }, []);

  const navigate = useCallback((route: ScreenRoute) => {
    setHistory((prev) => [...prev, route]);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const goBack = useCallback(() => {
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const switchTab = useCallback((tab: NavTab) => {
    setHistory([{ name: 'tabs', tab }]);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      showToast('تم تسجيل الخروج بنجاح');
    } catch {
      showToast('تعذر تسجيل الخروج');
    }
  };

  const handleLinkGoogleAccount = async () => {
    if (!firebaseUser) return;
    try {
      await linkWithPopup(firebaseUser, googleProvider);
      await firebaseUser.reload();
      await ensureUserWalletDoc(firebaseUser);
      showToast('تم ربط حساب Google الرسمي بنجاح');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/credential-already-in-use') {
        showToast('حساب Google مرتبط بحساب آخر بالفعل — يمكنك تسجيل الخروج والدخول به مباشرة.');
      } else if (code === 'auth/provider-already-linked') {
        showToast('حساب Google مرتبط مسبقًا بهذا الحساب.');
      } else {
        showToast('تعذر ربط حساب Google حاليًا — حاول مرة أخرى.');
      }
    }
  };

  const handleResendOwnerVerification = async () => {
    if (!firebaseUser) return;
    try {
      await sendEmailVerification(firebaseUser);
      showToast('تم إرسال رابط التأكيد إلى بريدك الإلكتروني');
    } catch {
      showToast('تعذر إرسال رابط التأكيد حاليًا');
    }
  };

  const handleCopyId = (id: string) => {
    if (!id) return;
    navigator.clipboard?.writeText(id).catch(() => {});
    showToast(`تم نسخ المعرّف: ${id}`);
  };

  const handleUpdateProfile = (patch: Partial<UserProfile>) => {
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...patch },
    }));
    if (firebaseUser && (patch.name !== undefined || patch.bio !== undefined || patch.country !== undefined)) {
      updateOwnProfileInFirestore(firebaseUser.uid, {
        displayName: patch.name,
        bio: patch.bio,
        country: patch.country,
      }).catch(() => {});
    }
  };

  const handleRecharge = (coinsAmount: number, priceUsd: string) => {
    showToast(`تم إرسال طلب شحن ${coinsAmount.toLocaleString('en-US')} كونز (${priceUsd}) للمراجعة.`);
  };

  const handleExchange = async (
    diamondsToConvert: number,
    mode: DiamondExchangeMode = 'to_coins',
    agencyInfo?: { agencyName?: string; agencyAccountId?: string },
  ): Promise<boolean> => {
    const quote = computeDiamondExchangeQuote(diamondsToConvert, mode);
    if (quote.diamondsSpent < 2) {
      showToast('الحد الأدنى للاستبدال هو 2 ألماسة (تُحوّل إلى 1 كوينز).');
      return false;
    }

    if (firebaseUser) {
      const res = await exchangeDiamondsInFirestore({
        uid: firebaseUser.uid,
        userName: liveProfile.name,
        diamondsAmount: diamondsToConvert,
        mode,
        agencyName: agencyInfo?.agencyName,
        agencyAccountId: agencyInfo?.agencyAccountId,
      });
      if (!res.ok) {
        showToast(res.message);
        return false;
      }
      setState((prev) => ({
        ...prev,
        diamonds: res.newDiamonds,
        coins: res.newCoins,
      }));
      showToast(
        mode === 'to_coins'
          ? `تم استبدال ${res.quote.diamondsSpent.toLocaleString('en-US')} ألماسة إلى ${res.quote.totalCoinsCredited.toLocaleString('en-US')} كونز (نصف القيمة).`
          : `تم إرسال طلب تحويل ${res.quote.diamondsSpent.toLocaleString('en-US')} ألماسة لوكيل الشحن بقيمة ${res.quote.totalCoinsCredited.toLocaleString('en-US')} كونز (نصف القيمة + 50,000 بونص).`,
      );
      return true;
    }

    // Local fallback when not signed in
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate(),
    ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes(),
    ).padStart(2, '0')}`;
    setState((prev) => ({
      ...prev,
      diamonds: Math.max(0, prev.diamonds - quote.diamondsSpent),
      coins: mode === 'to_coins' ? prev.coins + quote.totalCoinsCredited : prev.coins,
      invoices: [
        {
          id: `inv-${Date.now()}`,
          type: 'exchange',
          title:
            mode === 'to_coins'
              ? `استبدال ${quote.diamondsSpent.toLocaleString('en-US')} ألماسة إلى كونزات (نصف القيمة)`
              : `تحويل ${quote.diamondsSpent.toLocaleString('en-US')} ألماسة لوكيل الشحن (+50,000 بونص)`,
          amountLabel:
            mode === 'to_coins'
              ? `+${quote.totalCoinsCredited.toLocaleString('en-US')}`
              : `${quote.totalCoinsCredited.toLocaleString('en-US')} (لوكيل)`,
          deltaCoins: mode === 'to_coins' ? quote.totalCoinsCredited : 0,
          deltaDiamonds: -quote.diamondsSpent,
          date: dateStr,
        },
        ...prev.invoices,
      ],
    }));
    showToast(
      mode === 'to_coins'
        ? `تم تحويل ${quote.diamondsSpent.toLocaleString('en-US')} ألماسة إلى ${quote.totalCoinsCredited.toLocaleString('en-US')} كونز (نصف القيمة).`
        : `تم تسجيل تحويل ${quote.diamondsSpent.toLocaleString('en-US')} ألماسة لوكيل الشحن (${quote.totalCoinsCredited.toLocaleString('en-US')} كونز شاملة +50,000 بونص).`,
    );
    return true;
  };

  const handleUpdateRoom = (patch: Partial<RoomSettingsState>) => {
    const activeRoomId =
      currentRoute.name === 'voiceRoom' ? (currentRoute.roomId ?? '__default__') : '__default__';

    const persistable: PersistedRoomPrefs = {};
    if (patch.micLayout !== undefined && VALID_MIC_LAYOUTS.has(patch.micLayout)) persistable.micLayout = patch.micLayout;
    if (patch.micAppearance !== undefined) persistable.micAppearance = patch.micAppearance;
    if (patch.roomCover !== undefined) persistable.roomCover = patch.roomCover;
    if (patch.roomName !== undefined) persistable.roomName = patch.roomName;
    if (patch.roomTopic !== undefined) persistable.roomTopic = patch.roomTopic;
    if (patch.roomTopicDesc !== undefined) persistable.roomTopicDesc = patch.roomTopicDesc;
    if (patch.roomTag !== undefined) persistable.roomTag = patch.roomTag;
    if (patch.isLocked !== undefined) persistable.isLocked = patch.isLocked;
    if (patch.lockPin !== undefined) persistable.lockPin = patch.lockPin;
    if (patch.giftEffects !== undefined) persistable.giftEffects = patch.giftEffects;
    if (patch.giftSounds !== undefined) persistable.giftSounds = patch.giftSounds;
    if (patch.textChatEnabled !== undefined) persistable.textChatEnabled = patch.textChatEnabled;
    if (patch.publicScreenFloating !== undefined) persistable.publicScreenFloating = patch.publicScreenFloating;

    if (Object.keys(persistable).length > 0) {
      writeSavedRoomPrefs(activeRoomId, persistable);
      if (activeRoomId !== '__default__') {
        writeSavedRoomPrefs('__default__', persistable);
        if (persistable.micLayout !== undefined || persistable.isLocked !== undefined) {
          void updateRoomSettingsInFirestore(activeRoomId, {
            micLayout: persistable.micLayout,
            isLocked: persistable.isLocked,
          });
        }
      }
    }

    setState((prev) => ({
      ...prev,
      roomState: { ...prev.roomState, ...patch },
      customRoomCovers:
        patch.roomCover && activeRoomId !== '__default__'
          ? { ...prev.customRoomCovers, [activeRoomId]: patch.roomCover }
          : prev.customRoomCovers,
    }));
  };

  const handleAddRoomLog = (action: string) => {
    const now = new Date();
    const ts = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(
      now.getDate()
    ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    setState((prev) => ({
      ...prev,
      roomState: {
        ...prev.roomState,
        logs: [
          {
            id: `log-${Date.now()}`,
            user: prev.profile.name,
            userId: prev.profile.id,
            action,
            time: ts,
          },
          ...prev.roomState.logs,
        ].slice(0, 30),
      },
    }));
  };

  const handleSendGift = async (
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
  ): Promise<boolean> => {
    const qty = Math.max(1, Math.min(99, Math.floor(options?.quantity ?? 1)));
    const totalCoins = Math.max(0, Math.floor(price) * qty);
    if (state.coins < totalCoins) {
      showToast('رصيد الكونزات غير كافٍ — قم بالشحن من المحفظة');
      return false;
    }

    if (firebaseUser) {
      const txResult = await spendCoinsForGiftInFirestore({
        uid: firebaseUser.uid,
        senderName: liveProfile.name,
        roomId: options?.roomId,
        giftId,
        giftName,
        unitPrice: options?.unitPrice,
        quantity: qty,
        totalCoins,
        categoryLabel: options?.categoryLabel,
        recipients: options?.recipients,
      });
      if (!txResult.ok) {
        if (typeof txResult.balance === 'number') {
          setState((prev) => ({ ...prev, coins: txResult.balance! }));
        }
        showToast(txResult.message);
        return false;
      }
      setState((prev) => ({
        ...prev,
        coins: txResult.newBalance >= 0 ? txResult.newBalance : Math.max(0, prev.coins - totalCoins),
        profile: {
          ...prev.profile,
          wealthNeededXp: Math.max(0, prev.profile.wealthNeededXp - totalCoins),
        },
      }));
    } else {
      setState((prev) => ({
        ...prev,
        coins: Math.max(0, prev.coins - totalCoins),
        profile: {
          ...prev.profile,
          wealthNeededXp: Math.max(0, prev.profile.wealthNeededXp - totalCoins),
        },
      }));
    }

    syncUnifiedWalletSpend({
      requestId: generateRequestId('gift'),
      userId: state.profile.id,
      coinsAmount: totalCoins,
      reason: `إرسال هدية ${giftName} ×${qty} داخل الغرفة`,
    })
      .then((res) => {
        if (res.agencyLinked && res.state?.agency) {
          handleSyncCoinsFromAgency(res.state.agency.coinBalance);
        }
      })
      .catch(() => {});

    showToast(
      qty > 1
        ? `تم إرسال ${giftName} ×${qty} (-${totalCoins.toLocaleString('en-US')} كونز)`
        : `تم إرسال ${giftName} (-${totalCoins.toLocaleString('en-US')} كونز)`,
    );
    void giftId;
    return true;
  };

  const handleSpendCoins = (amount: number, reason: string): boolean => {
    if (state.coins < amount) {
      showToast('رصيد الكونزات غير كافٍ — قم بالشحن من المحفظة');
      return false;
    }
    setState((prev) => ({
      ...prev,
      coins: Math.max(0, prev.coins - amount),
      profile: {
        ...prev.profile,
        wealthNeededXp: Math.max(0, prev.profile.wealthNeededXp - amount),
      },
    }));
    syncUnifiedWalletSpend({
      requestId: generateRequestId('store'),
      userId: state.profile.id,
      coinsAmount: amount,
      reason,
    })
      .then((res) => {
        if (res.agencyLinked && res.state?.agency) {
          handleSyncCoinsFromAgency(res.state.agency.coinBalance);
        }
      })
      .catch(() => {});
    return true;
  };

  const handleEnterRoom = (room: RoomSummary) => {
    const allPrefs = readAllSavedRoomPrefs();
    const saved = allPrefs[room.id] || {};
    const liveDoc = liveRooms.find((r) => r.id === room.id);
    const resolvedMicLayout =
      saved.micLayout && VALID_MIC_LAYOUTS.has(saved.micLayout)
        ? saved.micLayout
        : liveDoc?.micLayout && VALID_MIC_LAYOUTS.has(liveDoc.micLayout)
          ? (liveDoc.micLayout as RoomSettingsState['micLayout'])
          : state.roomState.micLayout;

    setState((prev) => ({
      ...prev,
      roomState: {
        ...prev.roomState,
        ...saved,
        micLayout: resolvedMicLayout,
        roomName: saved.roomName || room.title,
        roomTag: saved.roomTag || room.category,
        roomCover:
          saved.roomCover ||
          prev.customRoomCovers[room.id] ||
          room.coverSrc ||
          prev.roomState.roomCover,
      },
    }));
    navigate({ name: 'voiceRoom', roomId: room.id });
  };

  const handleCreateRoom = async (payload: {
    title: string;
    country: CountryCode;
    category: 'Party' | 'Chat';
    tag: string;
    theme: RoomSummary['theme'];
    isLocked: boolean;
  }) => {
    if (!firebaseUser) return;
    try {
      const roomId = await createRealRoom({
        ...payload,
        hostId: firebaseUser.uid,
        hostName: liveProfile.name,
      });
      showToast('تم إنشاء الغرفة الصوتية وحفظها في Firebase');
      handleEnterRoom({
        id: roomId,
        title: payload.title,
        hostName: liveProfile.name,
        country: payload.country,
        category: payload.category,
        listeners: 1,
        theme: payload.theme,
        coverType: 'crown',
        tag: payload.tag,
      });
    } catch {
      showToast('تعذر إنشاء الغرفة — تحقق من صلاحيات Firestore.');
    }
  };

  const handleToggleFollowUser = async (userId: string) => {
    if (!firebaseUser) return;
    const target = directoryUsers.find((u) => u.id === userId);
    const currentlyFollowing = followSet.has(userId);
    try {
      await toggleFollowInFirestore(
        firebaseUser.uid,
        {
          uid: userId,
          displayName: target?.name || 'مستخدم',
          country: target?.country,
        },
        currentlyFollowing
      );
      showToast(currentlyFollowing ? 'تم إلغاء المتابعة' : 'تمت المتابعة بنجاح');
    } catch {
      showToast('تعذر تحديث حالة المتابعة');
    }
  };

  const handleBlockUser = async (user: SocialUser) => {
    if (!firebaseUser) return;
    try {
      await blockUserInFirestore(firebaseUser.uid, {
        uid: user.id,
        displayName: user.name,
        country: user.country,
      });
      showToast(`تمت إضافة ${user.name} إلى قائمة الحظر`);
    } catch {
      showToast('تعذر حظر المستخدم');
    }
  };

  const handleOpenChatWithUser = (user: SocialUser) => {
    const existing = state.threads.find(
      (t) => t.name === user.name || t.id === `thr-u-${user.id}`
    );
    if (existing) {
      navigate({ name: 'directChat', threadId: existing.id });
      return;
    }
    const newThreadId = `thr-u-${user.id}`;
    setState((prev) => ({
      ...prev,
      threads: [
        {
          id: newThreadId,
          name: user.name,
          time: 'الآن',
          preview: 'ابدأ المحادثة الآن',
          unread: 0,
          vipTier: user.vipTier,
          initials: user.initials,
          hue: user.hue,
          avatarSrc: user.avatarSrc,
          messages: [],
        },
        ...prev.threads,
      ],
    }));
    navigate({ name: 'directChat', threadId: newThreadId });
  };

  const handleToggleVipSetting = (key: keyof VipPrivacySettings) => {
    setState((prev) => ({
      ...prev,
      vipSettings: { ...prev.vipSettings, [key]: !prev.vipSettings[key] },
    }));
    showToast('تم تحديث إعداد الخصوصية');
  };

  const handleConvertCoinsToVip = (coinsToSpend: number, requestId: string) => {
    const result = executeCoinToVipConversion({
      state: state.vipSystem,
      availableCoins: state.coins,
      coinsToSpend,
      requestId,
      userId: state.profile.id,
      userName: state.profile.name,
    });
    if (!result.ok) {
      showToast(result.error ?? 'تعذر التحويل');
      return;
    }
    setState((prev) => ({
      ...prev,
      coins: Math.max(0, prev.coins + result.coinsDelta),
      vipSystem: result.nextState,
    }));
    if (result.coinsDelta < 0) {
      syncUnifiedWalletSpend({
        requestId: generateRequestId('vipconv'),
        userId: state.profile.id,
        coinsAmount: Math.abs(result.coinsDelta),
        reason: 'تحويل كوينز إلى نقاط VIP',
      })
        .then((res) => {
          if (res.agencyLinked && res.state?.agency) {
            handleSyncCoinsFromAgency(res.state.agency.coinBalance);
          }
        })
        .catch(() => {});
    }
    showToast(result.log?.note ?? 'تم تحويل الكوينز إلى نقاط VIP بنجاح');
  };

  const handleUpgradeVipTier = (targetLevel: VipLevelNumber, requestId: string) => {
    const result = executeVipUpgrade({
      state: state.vipSystem,
      targetLevel,
      requestId,
      userId: state.profile.id,
      userName: state.profile.name,
    });
    if (!result.ok) {
      showToast(result.error ?? 'تعذرت الترقية');
      return;
    }
    const daysLeft = getRemainingDays(result.nextState.tierExpirations[targetLevel]);
    setState((prev) => ({
      ...prev,
      vipSystem: result.nextState,
      profile: {
        ...prev.profile,
        vipTier: result.nextState.currentTier,
        vipDaysLeft: daysLeft,
      },
    }));
    showToast(`تمت الترقية إلى VIP ${targetLevel} بنجاح مع تراكم الصلاحيات السارية`);
  };

  const handleRunVipMaintenance = (requestId: string) => {
    const result = executeVipMaintenance({
      state: state.vipSystem,
      requestId,
      userId: state.profile.id,
      userName: state.profile.name,
    });
    if (!result.ok) {
      showToast(result.error ?? 'تعذر تنفيذ الصيانة');
      return;
    }
    const daysLeft = getRemainingDays(
      result.nextState.tierExpirations[result.nextState.currentTier]
    );
    setState((prev) => ({
      ...prev,
      vipSystem: result.nextState,
      profile: {
        ...prev.profile,
        vipTier: result.nextState.currentTier,
        vipDaysLeft: daysLeft,
      },
    }));
    showToast(result.log?.note ?? 'تم تنفيذ الصيانة بنجاح');
  };

  const handleSendDirectMessage = (threadId: string, text: string) => {
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    setState((prev) => ({
      ...prev,
      threads: prev.threads.map((thr) =>
        thr.id === threadId
          ? {
              ...thr,
              unread: 0,
              preview: text,
              time: timeStr,
              messages: [
                ...thr.messages,
                { id: `dm-${Date.now()}`, fromMe: true, text, time: timeStr },
              ],
            }
          : thr
      ),
    }));
  };

  const handleBuyOrEquipFrame = (id: string, name: string, price: number) => {
    if (state.ownedFrames.includes(id)) {
      setState((prev) => ({ ...prev, activeFrameId: id }));
      showToast(`تم تفعيل ${name}`);
      return;
    }
    if (state.coins < price) {
      showToast('رصيد الكونزات غير كافٍ لشراء هذا الإطار');
      return;
    }
    setState((prev) => ({
      ...prev,
      coins: prev.coins - price,
      ownedFrames: [...prev.ownedFrames, id],
      activeFrameId: id,
    }));
    syncUnifiedWalletSpend({
      requestId: generateRequestId('frame'),
      userId: state.profile.id,
      coinsAmount: price,
      reason: `شراء إطار ${name} من المتجر`,
    })
      .then((res) => {
        if (res.agencyLinked && res.state?.agency) {
          handleSyncCoinsFromAgency(res.state.agency.coinBalance);
        }
      })
      .catch(() => {});
    showToast(`تم شراء وتفعيل ${name}`);
  };

  // Loading gate while Firebase Auth initializes
  if (!authReady) {
    return (
      <div
        dir="rtl"
        className="min-h-screen w-full bg-[#0B0414] flex flex-col items-center justify-center gap-3 text-white"
      >
        <div className="w-10 h-10 rounded-full border-2 border-[#FFD700]/30 border-t-[#FFD700] animate-spin" />
        <p className="text-sm font-bold text-[#FFE066]">جارٍ التحقق من الجلسة...</p>
      </div>
    );
  }

  // Real Auth Gate — No unauthenticated mock app access
  if (!firebaseUser) {
    return <AuthScreen onAuthenticated={(u) => setFirebaseUser(u)} />;
  }

  // Banned user lock
  if (firestoreWallet?.banned) {
    return (
      <div
        dir="rtl"
        className="min-h-screen w-full bg-[#0B0414] flex items-center justify-center p-6 text-white"
      >
        <div className="max-w-md w-full rounded-3xl bg-[#1A0920] border border-rose-500/45 p-8 text-center space-y-4">
          <Ban className="w-12 h-12 text-rose-400 mx-auto" />
          <h1 className="text-xl font-extrabold">تم تقييد هذا الحساب</h1>
          <p className="text-sm text-white/70">
            تم حظر وصول هذا الحساب من قبل إدارة المنصة. يرجى التواصل مع الإدارة للمراجعة.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="h-11 px-6 rounded-full bg-rose-600 text-sm font-bold cursor-pointer"
          >
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  const isMainTabView = currentRoute.name === 'tabs';
  const activeTab: NavTab = currentRoute.name === 'tabs' ? currentRoute.tab : 'profile';
  const isFullscreenRoom = currentRoute.name === 'voiceRoom';

  const navItems: { id: NavTab; label: string }[] = [
    { id: 'messages', label: 'الرسائل' },
    { id: 'discovery', label: 'الغرف' },
    { id: 'leaderboard', label: 'المتصدرين' },
    { id: 'profile', label: 'حسابي' },
  ];

  const renderScreen = () => {
    switch (currentRoute.name) {
      case 'tabs':
        if (currentRoute.tab === 'discovery') {
          return (
            <DiscoveryScreen
              rooms={mappedRooms}
              customRoomCovers={state.customRoomCovers}
              onCreateRoom={handleCreateRoom}
              onNavigate={navigate}
              onEnterRoom={handleEnterRoom}
            />
          );
        }
        if (currentRoute.tab === 'leaderboard') {
          return (
            <LeaderboardScreen
              profiles={publicProfiles}
              rooms={mappedRooms}
              customRoomCovers={state.customRoomCovers}
              onEnterRoom={handleEnterRoom}
            />
          );
        }
        if (currentRoute.tab === 'messages') {
          return <MessagesScreen threads={state.threads} onNavigate={navigate} />;
        }
        return (
          <ProfileHubScreen
            profile={liveProfile}
            userEmail={displayUserEmail}
            isOwnerOrAdmin={isOwnerOrAdmin}
            isOwnerEmail={isOwnerEmail}
            isLegacySession={isLegacySession}
            needsOwnerEmailVerification={needsOwnerEmailVerification}
            onLinkGoogle={handleLinkGoogleAccount}
            onResendVerification={handleResendOwnerVerification}
            onSignOut={handleSignOut}
            onNavigate={navigate}
            onCopyId={handleCopyId}
          />
        );

      case 'ownerAdmin':
        return (
          <OwnerAdminScreen
            firebaseUser={firebaseUser}
            firestoreWallet={firestoreWallet}
            isDelegatedAdmin={isDelegatedAdmin}
            onOpenRechargeAgencyAdmin={() => navigate({ name: 'rechargeAgencyAdmin' })}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'ownerManagement':
        return (
          <OwnerManagementPanel
            firebaseUser={firebaseUser}
            firestoreWallet={firestoreWallet}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'levels':
        return (
          <LevelsScreen
            profile={liveProfile}
            initialTab={currentRoute.initialTab}
            onBack={goBack}
          />
        );

      case 'publicProfile': {
        const targetUser = currentRoute.userId
          ? directoryUsers.find((u) => u.id === currentRoute.userId)
          : undefined;
        return (
          <PublicProfileScreen
            profile={liveProfile}
            targetUser={targetUser}
            isOwnerEmail={isOwnerEmail}
            rooms={mappedRooms}
            onToggleFollow={handleToggleFollowUser}
            onBlockUser={handleBlockUser}
            onEnterRoom={handleEnterRoom}
            onOpenChat={handleOpenChatWithUser}
            onNavigate={navigate}
            onCopyId={handleCopyId}
            onToast={showToast}
            onBack={goBack}
          />
        );
      }

      case 'svipClub':
        return (
          <SvipClubScreen
            initialTier={currentRoute.initialTier ?? 2}
            onActivate={(tier) => {
              showToast(`تم عرض باقة SVIP${tier} — يتطلب التفعيل موافقة الإدارة أو الرصيد المعتمد.`);
            }}
            onBack={goBack}
          />
        );

      case 'editProfile':
        return (
          <EditProfileScreen
            profile={liveProfile}
            onUpdateProfile={handleUpdateProfile}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'wallet':
        return (
          <WalletScreen
            initialTab={currentRoute.initialTab}
            coins={state.coins}
            diamonds={state.diamonds}
            vipPoints={state.vipSystem.vipPoints}
            invoices={state.invoices}
            firebaseUser={firebaseUser}
            firestoreWallet={firestoreWallet}
            onRecharge={handleRecharge}
            onExchange={handleExchange}
            onOpenRechargeAgency={() => navigate({ name: 'rechargeAgency' })}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'voiceRoom': {
        const activeId = currentRoute.roomId ?? '__default__';
        const savedPrefs = readAllSavedRoomPrefs()[activeId];
        const liveDoc = liveRooms.find((r) => r.id === activeId);
        const resolvedMicLayout =
          savedPrefs?.micLayout && VALID_MIC_LAYOUTS.has(savedPrefs.micLayout)
            ? savedPrefs.micLayout
            : liveDoc?.micLayout && VALID_MIC_LAYOUTS.has(liveDoc.micLayout)
              ? (liveDoc.micLayout as RoomSettingsState['micLayout'])
              : state.roomState.micLayout;
        const effectiveRoomState: RoomSettingsState = {
          ...state.roomState,
          ...(savedPrefs || {}),
          micLayout: resolvedMicLayout,
        };
        return (
          <VoiceRoomScreen
            roomId={activeId}
            profile={liveProfile}
            coins={state.coins}
            roomState={effectiveRoomState}
            users={directoryUsers}
            equippedWave={equippedLoadout.wave}
            equippedEntry={equippedLoadout.entry}
            onUpdateRoom={handleUpdateRoom}
            onAddLog={handleAddRoomLog}
            onSendGift={handleSendGift}
            onCoinsSynced={(bal) => setState((prev) => ({ ...prev, coins: bal }))}
            onOpenWallet={() => navigate({ name: 'wallet', initialTab: 'recharge' })}
            onOpenUserProfile={(u) => navigate({ name: 'publicProfile', userId: u.id })}
            onOpenChat={handleOpenChatWithUser}
            onToggleFollow={handleToggleFollowUser}
            onToast={showToast}
            onExit={goBack}
          />
        );
      }

      case 'vipCenter':
        return (
          <VipCenterScreen
            initialTier={currentRoute.initialTier ?? state.vipSystem.currentTier}
            profileName={liveProfile.name}
            profileAvatar={liveProfile.avatar}
            profileId={liveProfile.accountId || liveProfile.id}
            coins={state.coins}
            vipSystem={state.vipSystem}
            onConvertCoins={handleConvertCoinsToVip}
            onUpgradeTier={handleUpgradeVipTier}
            onRunMaintenance={handleRunVipMaintenance}
            onBack={goBack}
          />
        );

      case 'settings':
        return (
          <SettingsScreen
            isOwnerEmail={isOwnerEmail}
            onNavigate={navigate}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'vipSettings':
        return (
          <VipSettingsScreen
            settings={state.vipSettings}
            onToggle={handleToggleVipSetting}
            onBack={goBack}
          />
        );

      case 'blacklist':
        return (
          <BlacklistScreen
            blacklist={blacklistUsers}
            onUnblock={async (id) => {
              try {
                await unblockUserInFirestore(firebaseUser.uid, id);
                showToast('تم إلغاء الحظر بنجاح');
              } catch {
                showToast('تعذر إلغاء الحظر');
              }
            }}
            onBack={goBack}
          />
        );

      case 'language':
        return (
          <LanguageScreen
            selected={state.language}
            onSelect={(lang) => {
              setState((prev) => ({ ...prev, language: lang }));
              showToast('تم تحديث اللغة المفضلة');
            }}
            onBack={goBack}
          />
        );

      case 'myEvents':
        return <MyEventsScreen onBack={goBack} />;

      case 'shop':
        return (
          <ShopScreen
            uid={firebaseUser.uid}
            profileName={liveProfile.name}
            profileAvatar={liveProfile.avatar}
            coins={state.coins}
            ownedFrames={state.ownedFrames}
            activeFrameId={state.activeFrameId}
            onBuyOrEquipFrame={handleBuyOrEquipFrame}
            onSpendCoins={handleSpendCoins}
            onLoadoutChange={setEquippedLoadout}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'medals':
        return <MedalsScreen onBack={goBack} />;

      case 'agency':
        return (
          <AgencyScreen
            agencyName={liveProfile.agencyName}
            agencyId={liveProfile.agencyId}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'rechargeAgency':
        return (
          <RechargeAgencyScreen
            userId={liveProfile.id}
            userName={liveProfile.name}
            onSyncCoinsFromAgency={handleSyncCoinsFromAgency}
            onOpenAdmin={() => navigate({ name: 'rechargeAgencyAdmin' })}
            canOpenAdmin={isOwnerEmail}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'rechargeAgencyAdmin':
        if (!isOwnerEmail) {
          return (
            <div className="min-h-screen w-full bg-[#0B0614] flex items-center justify-center p-6 text-center text-white">
              <div className="max-w-sm w-full rounded-3xl bg-[#1A0920] border border-rose-500/40 p-7 space-y-4">
                <ShieldCheck className="w-10 h-10 text-rose-400 mx-auto" />
                <h2 className="text-lg font-extrabold">وصول مقيد</h2>
                <p className="text-xs text-white/70">
                  لوحة إدارة وكالات الشحن متاحة فقط لحسابَي المالك الرسميين.
                </p>
                <button
                  type="button"
                  onClick={goBack}
                  className="px-6 h-10 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold cursor-pointer"
                >
                  رجوع
                </button>
              </div>
            </div>
          );
        }
        return (
          <RechargeAgencyAdminScreen
            currentUserId={liveProfile.id}
            currentUserName={liveProfile.name}
            onAgencyCoinsMaybeChanged={syncAgencyWallet}
            onToast={showToast}
            onBack={goBack}
          />
        );

      case 'search':
        return (
          <SearchScreen
            rooms={mappedRooms}
            recentIds={state.recentSearchIds}
            onClearHistory={() => {
              setState((prev) => ({ ...prev, recentSearchIds: [] }));
              showToast('تم مسح سجل البحث');
            }}
            onEnterRoom={handleEnterRoom}
            onBack={goBack}
          />
        );

      case 'userList': {
        const list =
          currentRoute.kind === 'following'
            ? followingUsers
            : currentRoute.kind === 'followers'
            ? []
            : currentRoute.kind === 'friends'
            ? []
            : [];
        return (
          <UserListScreen
            kind={currentRoute.kind}
            users={list}
            onToggleFollow={handleToggleFollowUser}
            onOpenProfile={(u) => navigate({ name: 'publicProfile', userId: u.id })}
            onBack={goBack}
          />
        );
      }

      case 'systemChat':
        return <SystemChatScreen kind={currentRoute.kind} onBack={goBack} />;

      case 'directChat': {
        const thr = state.threads.find((t) => t.id === currentRoute.threadId);
        if (!thr) {
          return <MessagesScreen threads={state.threads} onNavigate={navigate} />;
        }
        return (
          <DirectChatScreen
            thread={thr}
            onSend={(text) => handleSendDirectMessage(thr.id, text)}
            onBack={goBack}
          />
        );
      }
    }
  };

  return (
    <div dir="rtl" className="min-h-screen w-full bg-[#0B0614] text-white">
      <ToastBanner message={toast} />

      {/* Desktop RTL Side Navigation Rail */}
      {!isFullscreenRoom && (
        <aside className="hidden lg:flex fixed top-0 right-0 bottom-0 w-64 z-40 flex-col justify-between bg-[#14050B]/92 backdrop-blur-xl border-l border-[#FFD700]/20 px-4 py-6">
          <div>
            <div className="px-3 mb-7 flex items-center justify-between">
              <span className="text-2xl font-extrabold gold-gradient-text tracking-wide">
                لمتنا
              </span>
              {liveProfile.vipTier > 0 && <VipMiniBadge tier={liveProfile.vipTier} />}
            </div>

            <nav className="space-y-1.5">
              {navItems
                .slice()
                .reverse()
                .map((item) => {
                  const active = isMainTabView && activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => switchTab(item.id)}
                      className={`w-full flex items-center justify-between px-3.5 py-3 rounded-2xl transition-colors cursor-pointer ${
                        active
                          ? 'bg-gradient-to-l from-[#7F1D1D]/65 via-[#4A0D18]/75 to-transparent border border-[#FFD700]/40 text-[#FFF3B0]'
                          : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <BottomNavRoyalIcon kind={item.id} active={active} />
                        <span className="text-base font-bold">{item.label}</span>
                      </div>
                    </button>
                  );
                })}
            </nav>

            <div className="mt-6 pt-6 border-t border-white/10 space-y-1.5">
              {isOwnerOrAdmin && (
                <button
                  type="button"
                  onClick={() => navigate({ name: 'ownerAdmin' })}
                  className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-extrabold text-[#FFE066] bg-[#FFD700]/10 border border-[#FFD700]/30 hover:bg-[#FFD700]/20 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-[#FFD700]" />
                  <span>لوحة المالك والإدارة</span>
                </button>
              )}
              {isOwnerEmail && (
                <button
                  type="button"
                  onClick={() => navigate({ name: 'ownerManagement' })}
                  className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-extrabold text-cyan-200 bg-cyan-500/10 border border-cyan-400/30 hover:bg-cyan-500/20 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-cyan-300" />
                  <span>لوحة إدارة المالك</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate({ name: 'voiceRoom', roomId: liveProfile.id })}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <Home className="w-4 h-4 text-[#FFD700]" />
                <span>غرفتي الصوتية</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: 'wallet', initialTab: 'recharge' })}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <Wallet className="w-4 h-4 text-[#FFD700]" />
                <span>المحفظة</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: 'vipCenter', initialTier: liveProfile.vipTier })}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-purple-300" />
                <span>مركز VIP</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: 'rechargeAgency' })}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <Coins className="w-4 h-4 text-emerald-300" />
                <span>وكالة الشحن</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: 'settings' })}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <Settings className="w-4 h-4 text-white/65" />
                <span>الإعدادات</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-rose-200/80 hover:text-rose-100 hover:bg-rose-500/10 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-black/35 border border-[#FFD700]/20 p-3.5 text-center">
            <p className="text-[11px] text-white/55 mb-0.5">رصيد الكونزات</p>
            <p className="text-lg font-extrabold text-[#FACC15] tabular-nums">
              {state.coins.toLocaleString('en-US')}
            </p>
          </div>
        </aside>
      )}

      {/* Main Content Canvas */}
      <main className={!isFullscreenRoom ? 'lg:pr-64 min-h-screen' : 'min-h-screen'}>
        {renderScreen()}
      </main>

      {/* Mobile Floating Royal Bottom Navigation Bar */}
      {isMainTabView && (
        <nav
          aria-label="التنقل الرئيسي"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-20 bg-gradient-to-t from-[#160409]/98 via-[#2C0712]/95 to-[#1D0514]/88 backdrop-blur-xl border-t border-[#FFD700]/40 shadow-[0_-12px_36px_rgba(0,0,0,0.65)]"
        >
          <div className="h-full max-w-md mx-auto grid grid-cols-4 items-center px-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  aria-label={item.label}
                  className="relative h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                >
                  {active && (
                    <span className="absolute top-0 w-10 h-0.5 rounded-full bg-gradient-to-l from-[#FFF3B0] via-[#FFD700] to-[#B45309] shadow-[0_0_10px_#FFD700]" />
                  )}
                  <div className="relative">
                    <BottomNavRoyalIcon kind={item.id} active={active} />
                  </div>
                  <span
                    className={`text-[11px] font-extrabold transition-colors ${
                      active ? 'text-[#FFE066]' : 'text-white/65'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
