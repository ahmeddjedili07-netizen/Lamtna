import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { CountryCode, RoomSummary, SocialUser } from '../types/app';
import {
  sanitizeLuckyPrices,
  type LuckyDrawRecord,
  type LuckyGiftConfig,
} from '../types/luckyGifts';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ADMIN_EMAIL,
  resolveVipTierFromPoints,
  type FirestoreUserWallet,
  type UserRole,
} from './walletFirestore';

export interface PublicProfileDoc {
  uid: string;
  accountId?: string;
  displayName: string;
  photoURL?: string;
  country: CountryCode;
  bio?: string;
  vipTier: number;
  charmLevel: number;
  wealthLevel: number;
  cpScore: number;
  isOnline: boolean;
  currentRoomId?: string;
  ownedRoomId?: string;
  roomLocked: boolean;
  lastActiveAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VoiceRoomDoc {
  id: string;
  title: string;
  hostId: string;
  hostName: string;
  country: CountryCode;
  category: 'Party' | 'Chat';
  listeners: number;
  theme: RoomSummary['theme'];
  tag: string;
  isLocked: boolean;
  coverUrl?: string;
  micLayout?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AdminGrantDoc {
  uid: string;
  note?: string;
  grantedBy: string;
  createdAt?: Timestamp | null;
}

export interface AppAgencyConfig {
  agencyName?: string;
  agencyId?: string;
  contactNote?: string;
  updatedAt?: Timestamp | null;
}

export function mapVoiceRoomDocToSummary(room: VoiceRoomDoc, index: number): RoomSummary {
  return {
    id: room.id,
    title: room.title,
    hostName: room.hostName,
    country: room.country,
    category: room.category,
    listeners: room.listeners,
    rank: index === 0 ? 1 : index === 1 ? 2 : index === 2 ? 3 : undefined,
    theme: room.theme,
    coverType: index % 2 === 0 ? 'crown' : 'stage',
    coverSrc: room.coverUrl,
    tag: room.tag,
  };
}

export function mapPublicProfileToSocialUser(
  p: PublicProfileDoc,
  followingSet: Set<string>
): SocialUser {
  const lastActiveMs = p.lastActiveAt?.toMillis?.() ?? Date.now();
  const daysAgo = Math.max(0, Math.floor((Date.now() - lastActiveMs) / (1000 * 60 * 60 * 24)));
  const hueOptions = [
    'from-amber-500 to-rose-900',
    'from-purple-500 to-indigo-900',
    'from-emerald-500 to-teal-900',
    'from-fuchsia-500 to-purple-900',
  ];
  const hueIdx = p.uid.charCodeAt(0) % hueOptions.length;
  return {
    id: p.uid,
    accountId: p.accountId,
    name: p.displayName,
    bio: p.bio || '',
    gender: 'male',
    age: 0,
    country: p.country,
    vipTier: p.vipTier,
    charmLevel: p.charmLevel,
    wealthLevel: p.wealthLevel,
    isFollowing: followingSet.has(p.uid),
    initials: (p.displayName[0] || 'م').toUpperCase(),
    hue: hueOptions[hueIdx],
    avatarSrc: p.photoURL,
    currentRoomId: p.currentRoomId,
    ownedRoomId: p.ownedRoomId,
    roomLocked: p.roomLocked,
    lastActiveDaysAgo: daysAgo,
    isHost: Boolean(p.ownedRoomId),
  };
}

/** Check if the given uid has a delegated admin grant document. */
export async function checkIsDelegatedAdmin(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

/** Live subscription to real voice rooms in Firestore. */
export function subscribeRooms(
  onData: (rooms: VoiceRoomDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'rooms';
  const q = query(collection(db, path), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as VoiceRoomDoc)
        .sort((a, b) => b.listeners - a.listeners);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

/** Create a real voice room owned by the authenticated user. */
export async function createRealRoom(params: {
  title: string;
  hostId: string;
  hostName: string;
  country: CountryCode;
  category: 'Party' | 'Chat';
  tag: string;
  theme: RoomSummary['theme'];
  isLocked?: boolean;
}): Promise<string> {
  const roomId = `room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const path = `rooms/${roomId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', roomId), {
      id: roomId,
      title: params.title.trim().slice(0, 80),
      hostId: params.hostId,
      hostName: params.hostName.trim().slice(0, 80),
      country: params.country,
      category: params.category,
      listeners: 1,
      theme: params.theme,
      tag: (params.tag.trim() || 'مجلس صوتي').slice(0, 40),
      isLocked: Boolean(params.isLocked),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'publicProfiles', params.hostId),
      {
        ownedRoomId: roomId,
        currentRoomId: roomId,
        roomLocked: Boolean(params.isLocked),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();
    return roomId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteRealRoom(roomId: string): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await deleteDoc(doc(db, 'rooms', roomId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function toggleRoomLock(roomId: string, isLocked: boolean): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      isLocked,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateRoomSettingsInFirestore(
  roomId: string,
  patch: { micLayout?: number; isLocked?: boolean }
): Promise<void> {
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof patch.micLayout === 'number') clean.micLayout = patch.micLayout;
  if (typeof patch.isLocked === 'boolean') clean.isLocked = patch.isLocked;
  if (Object.keys(clean).length <= 1) return;
  try {
    await updateDoc(doc(db, 'rooms', roomId), clean);
  } catch {
    // Non-host or non-Firestore rooms persist locally without throwing
  }
}

/** Live subscription to non-PII public profiles for discovery and leaderboards. */
export function subscribePublicProfiles(
  onData: (profiles: PublicProfileDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'publicProfiles';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as PublicProfileDoc));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

/** Sync owner's edited non-PII fields across /users/{uid} and /publicProfiles/{uid}. */
export async function updateOwnProfileInFirestore(
  uid: string,
  patch: { displayName?: string; bio?: string; country?: CountryCode }
): Promise<void> {
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.displayName !== undefined) clean.displayName = patch.displayName.trim().slice(0, 80);
  if (patch.bio !== undefined) clean.bio = patch.bio.trim().slice(0, 300);
  if (patch.country !== undefined) clean.country = patch.country;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), clean);
    batch.update(doc(db, 'publicProfiles', uid), clean);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

/** Real per-user follow toggle persisted under /users/{uid}/follows/{targetUid}. */
export async function toggleFollowInFirestore(
  myUid: string,
  target: { uid: string; displayName: string; country?: string },
  currentlyFollowing: boolean
): Promise<void> {
  const path = `users/${myUid}/follows/${target.uid}`;
  try {
    const ref = doc(db, 'users', myUid, 'follows', target.uid);
    if (currentlyFollowing) {
      await deleteDoc(ref);
    } else {
      await setDoc(ref, {
        targetUid: target.uid,
        displayName: target.displayName.slice(0, 80),
        country: (target.country || 'DZ').slice(0, 4),
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function blockUserInFirestore(
  myUid: string,
  target: { uid: string; displayName: string; country?: string }
): Promise<void> {
  const path = `users/${myUid}/blocks/${target.uid}`;
  try {
    await setDoc(doc(db, 'users', myUid, 'blocks', target.uid), {
      targetUid: target.uid,
      displayName: target.displayName.slice(0, 80),
      country: (target.country || 'DZ').slice(0, 4),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unblockUserInFirestore(myUid: string, targetUid: string): Promise<void> {
  const path = `users/${myUid}/blocks/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'users', myUid, 'blocks', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserRelations(
  uid: string,
  kind: 'follows' | 'blocks',
  onData: (items: { targetUid: string; displayName: string; country?: string }[]) => void
): Unsubscribe {
  const q = query(collection(db, 'users', uid, kind), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as { targetUid: string; displayName: string; country?: string };
          return {
            targetUid: data.targetUid || d.id,
            displayName: data.displayName || 'مستخدم',
            country: data.country,
          };
        })
      );
    },
    () => onData([])
  );
}

/** OWNER / ADMIN ONLY: live subscription to all registered user accounts (with real email/phone/UID). */
export function subscribeAllUsersAdmin(
  onData: (users: FirestoreUserWallet[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'users';
  const q = query(collection(db, path), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreUserWallet)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

/** OWNER / ADMIN ONLY: update user coins, diamonds, VIP points, or ban status atomically. */
export async function adminUpdateUserAccount(
  targetUid: string,
  patch: {
    coins?: number;
    diamonds?: number;
    vipPoints?: number;
    banned?: boolean;
    role?: UserRole;
  }
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const userPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const pubPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.coins !== undefined) userPatch.coins = Math.max(0, Math.floor(patch.coins));
    if (patch.diamonds !== undefined) userPatch.diamonds = Math.max(0, Math.floor(patch.diamonds));
    if (patch.vipPoints !== undefined) {
      const pts = Math.max(0, Math.floor(patch.vipPoints));
      const tier = resolveVipTierFromPoints(pts);
      userPatch.vipPoints = pts;
      userPatch.vipTier = tier;
      pubPatch.vipTier = tier;
    }
    if (patch.banned !== undefined) userPatch.banned = patch.banned;
    if (patch.role !== undefined) userPatch.role = patch.role;

    const batch = writeBatch(db);
    batch.update(doc(db, 'users', targetUid), userPatch);
    if (Object.keys(pubPatch).length > 1) {
      batch.set(doc(db, 'publicProfiles', targetUid), pubPatch, { merge: true });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** OWNER ONLY (verified Ahmeddjedili7@gmail.com): list/grant/revoke delegated admins. */
export function subscribeAdminGrants(
  onData: (admins: AdminGrantDoc[]) => void
): Unsubscribe {
  const q = query(collection(db, 'admins'), limit(50));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as AdminGrantDoc)),
    () => onData([])
  );
}

export async function grantAdminByUid(uid: string, note: string): Promise<void> {
  const cleanUid = uid.trim();
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      note: note.trim().slice(0, 120),
      grantedBy: ADMIN_EMAIL,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeAdminByUid(uid: string): Promise<void> {
  const path = `admins/${uid}`;
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeAgencyConfig(
  onData: (config: AppAgencyConfig | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'appConfig', 'agency'),
    (snap) => onData(snap.exists() ? (snap.data() as AppAgencyConfig) : null),
    () => onData(null)
  );
}

export async function saveAgencyConfig(config: {
  agencyName: string;
  agencyId: string;
  contactNote: string;
}): Promise<void> {
  const path = 'appConfig/agency';
  try {
    await setDoc(doc(db, 'appConfig', 'agency'), {
      agencyName: config.agencyName.trim().slice(0, 80),
      agencyId: config.agencyId.trim().slice(0, 64),
      contactNote: config.contactNote.trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface UserReportDoc {
  id: string;
  reporterUid: string;
  reporterName?: string;
  targetType: 'user' | 'room' | 'photo';
  targetId: string;
  targetName?: string;
  reason: string;
  details?: string;
  status: 'pending' | 'resolved' | 'dismissed';
  resolutionNote?: string;
  createdAt?: Timestamp | null;
  reviewedAt?: Timestamp | null;
}

export function subscribeReports(
  onData: (reports: UserReportDoc[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'reports';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<UserReportDoc, 'id'>) }))
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    },
  );
}

export async function submitUserReport(params: {
  reporterUid: string;
  reporterName?: string;
  targetType: 'user' | 'room' | 'photo';
  targetId: string;
  targetName?: string;
  reason: string;
  details?: string;
}): Promise<string> {
  const reportId = `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const path = `reports/${reportId}`;
  try {
    const payload: Record<string, unknown> = {
      reporterUid: params.reporterUid,
      targetType: params.targetType,
      targetId: params.targetId.slice(0, 128),
      reason: params.reason.trim().slice(0, 200),
      status: 'pending',
      createdAt: serverTimestamp(),
    };
    if (params.reporterName) payload.reporterName = params.reporterName.trim().slice(0, 80);
    if (params.targetName) payload.targetName = params.targetName.trim().slice(0, 80);
    if (params.details) payload.details = params.details.trim().slice(0, 600);
    await setDoc(doc(db, 'reports', reportId), payload);
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateReportStatus(
  reportId: string,
  status: 'pending' | 'resolved' | 'dismissed',
  resolutionNote?: string,
): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    const clean: Record<string, unknown> = {
      status,
      reviewedAt: serverTimestamp(),
    };
    if (resolutionNote !== undefined) clean.resolutionNote = resolutionNote.trim().slice(0, 240);
    await updateDoc(doc(db, 'reports', reportId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReport(reportId: string): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    await deleteDoc(doc(db, 'reports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/** Owner-only: clear or update a user's public profile photo URL. */
export async function adminUpdateProfilePhoto(uid: string, photoURL: string): Promise<void> {
  const path = `publicProfiles/${uid}`;
  try {
    await updateDoc(doc(db, 'publicProfiles', uid), {
      photoURL: photoURL.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Owner-only: update or clear a room's cover/background URL. */
export async function adminUpdateRoomCover(roomId: string, coverUrl: string): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      coverUrl: coverUrl.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface RoomGiftEventDoc {
  id: string;
  senderUid: string;
  senderName: string;
  senderAvatar?: string;
  recipientName?: string;
  recipientUids?: string[];
  recipientNames?: string[];
  recipientSeats?: number[];
  giftId: string;
  giftName: string;
  categoryLabel?: string;
  quantity: number;
  unitPrice: number;
  totalCoins: number;
  videoUrl?: string;
  svgaUrl?: string;
  imageUrl?: string;
  isLucky?: boolean;
  luckyGiftId?: string;
  isWin?: boolean;
  multiplier?: number;
  prizeCoins?: number;
  drawId?: string;
  createdAt?: Timestamp | null;
}

/** Broadcasts a sent gift into /rooms/{roomId}/giftEvents so everyone in the room plays it live. */
export async function broadcastRoomGiftEvent(
  roomId: string,
  event: Omit<RoomGiftEventDoc, 'id' | 'createdAt'>,
): Promise<string | null> {
  if (!roomId || roomId === '__default__') return null;
  const eventId = `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const payload: Record<string, unknown> = {
    senderUid: event.senderUid,
    senderName: event.senderName.trim().slice(0, 80) || 'مستخدم',
    giftId: event.giftId.slice(0, 300),
    giftName: event.giftName.trim().slice(0, 120) || 'هدية',
    quantity: Math.max(1, Math.min(99, Math.floor(event.quantity))),
    unitPrice: Math.max(0, Math.floor(event.unitPrice)),
    totalCoins: Math.max(0, Math.floor(event.totalCoins)),
    createdAt: serverTimestamp(),
  };
  if (event.senderAvatar && (event.senderAvatar.startsWith('http') || event.senderAvatar.startsWith('/')) && event.senderAvatar.length <= 1000) {
    payload.senderAvatar = event.senderAvatar;
  }
  if (event.recipientName) {
    payload.recipientName = event.recipientName.trim().slice(0, 160);
  }
  if (Array.isArray(event.recipientUids) && event.recipientUids.length > 0) {
    payload.recipientUids = event.recipientUids.slice(0, 30);
  }
  if (Array.isArray(event.recipientNames) && event.recipientNames.length > 0) {
    payload.recipientNames = event.recipientNames.slice(0, 30);
  }
  if (Array.isArray(event.recipientSeats) && event.recipientSeats.length > 0) {
    payload.recipientSeats = event.recipientSeats.slice(0, 30);
  }
  if (event.categoryLabel) {
    payload.categoryLabel = event.categoryLabel.trim().slice(0, 60);
  }
  if (event.videoUrl && event.videoUrl.length <= 1200) {
    payload.videoUrl = event.videoUrl;
  }
  if (event.svgaUrl && event.svgaUrl.length <= 1200) {
    payload.svgaUrl = event.svgaUrl;
  }
  if (event.imageUrl && event.imageUrl.length <= 1200) {
    payload.imageUrl = event.imageUrl;
  }
  if (typeof event.isLucky === 'boolean') payload.isLucky = event.isLucky;
  if (event.luckyGiftId) payload.luckyGiftId = event.luckyGiftId.slice(0, 64);
  if (typeof event.isWin === 'boolean') payload.isWin = event.isWin;
  if (typeof event.multiplier === 'number') payload.multiplier = Math.max(0, Math.min(500, event.multiplier));
  if (typeof event.prizeCoins === 'number') payload.prizeCoins = Math.max(0, Math.floor(event.prizeCoins));
  if (event.drawId && /^[a-zA-Z0-9_-]{1,128}$/.test(event.drawId)) payload.drawId = event.drawId;
  try {
    await setDoc(doc(db, 'rooms', roomId, 'giftEvents', eventId), payload);
    return eventId;
  } catch (err) {
    console.warn('broadcastRoomGiftEvent skipped:', err);
    return null;
  }
}

/** Subscribes to newly added gift events in a Firestore room. */
export function subscribeRoomGiftEvents(
  roomId: string,
  onNewEvent: (ev: RoomGiftEventDoc) => void,
): Unsubscribe {
  if (!roomId || roomId === '__default__') {
    return () => {};
  }
  const seen = new Set<string>();
  let initialized = false;
  const q = query(collection(db, 'rooms', roomId, 'giftEvents'), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      if (!initialized) {
        snap.docs.forEach((d) => seen.add(d.id));
        initialized = true;
        return;
      }
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        if (seen.has(change.doc.id)) return;
        seen.add(change.doc.id);
        const data = change.doc.data() as Omit<RoomGiftEventDoc, 'id'>;
        onNewEvent({ id: change.doc.id, ...data });
      });
    },
    () => {},
  );
}

// ============================================================================
// REAL-TIME MIC SEATS (Strictly real Firebase accounts — ZERO fake occupants)
// ============================================================================
export interface RoomSeatDoc {
  seatNum: number;
  uid: string;
  accountId?: string;
  name: string;
  avatar?: string;
  muted: boolean;
  reaction?: string;
  joinedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function subscribeRoomSeats(
  roomId: string,
  onData: (seats: Record<number, RoomSeatDoc>) => void,
): Unsubscribe {
  if (!roomId || roomId === '__default__') {
    onData({});
    return () => {};
  }
  const q = query(collection(db, 'rooms', roomId, 'seats'), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<number, RoomSeatDoc> = {};
      snap.docs.forEach((d) => {
        const data = d.data() as RoomSeatDoc;
        const num = Number(data.seatNum || d.id);
        if (Number.isFinite(num) && num >= 1 && num <= 30 && data.uid) {
          map[num] = { ...data, seatNum: num };
        }
      });
      onData(map);
    },
    () => onData({}),
  );
}

export async function ensurePersonalRoomInFirestore(
  roomId: string,
  host: {
    uid: string;
    name: string;
    country?: string;
    title?: string;
  },
): Promise<boolean> {
  if (!roomId || roomId === '__default__' || roomId !== host.uid) return false;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(roomId)) return false;
  try {
    const roomRef = doc(db, 'rooms', roomId);
    const snap = await getDoc(roomRef);
    if (snap.exists()) return true;
    const country =
      host.country && host.country.length >= 2 && host.country.length <= 4
        ? host.country
        : 'DZ';
    const title = (host.title || 'غرفة لمتنا الملكية').trim().slice(0, 80) || 'غرفة لمتنا الملكية';
    const batch = writeBatch(db);
    batch.set(roomRef, {
      id: roomId,
      title,
      hostId: host.uid,
      hostName: host.name.trim().slice(0, 80) || 'مستخدم',
      country,
      category: 'Party',
      listeners: 1,
      theme: 'violet',
      tag: 'مجلس صوتي',
      isLocked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'publicProfiles', host.uid),
      {
        ownedRoomId: roomId,
        currentRoomId: roomId,
        roomLocked: false,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    await batch.commit();
    return true;
  } catch (err) {
    console.warn('ensurePersonalRoomInFirestore failed:', err);
    return false;
  }
}

export async function takeRoomSeatInFirestore(
  roomId: string,
  params: {
    seatNum: number;
    previousSeatNum?: number;
    uid: string;
    accountId?: string;
    name: string;
    avatar?: string;
    muted: boolean;
    roomMeta?: {
      title?: string;
      country?: string;
    };
  },
): Promise<{ ok: boolean; message?: string }> {
  if (!roomId || roomId === '__default__') {
    return { ok: false, message: 'معرّف الغرفة غير صالح.' };
  }
  const seatNum = Math.floor(params.seatNum);
  if (seatNum < 1 || seatNum > 30) {
    return { ok: false, message: 'رقم الميكروفون غير صالح.' };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(roomId)) {
    return { ok: false, message: 'معرّف الغرفة غير مدعوم.' };
  }

  try {
    const roomRef = doc(db, 'rooms', roomId);
    const seatRef = doc(db, 'rooms', roomId, 'seats', String(seatNum));
    const [roomSnap, seatSnap] = await Promise.all([getDoc(roomRef), getDoc(seatRef)]);

    // If this seat is already occupied by someone else, reject cleanly
    if (seatSnap.exists() && seatSnap.data()?.uid && seatSnap.data()?.uid !== params.uid) {
      return {
        ok: false,
        message: `هذا الميكروفون مشغول حالياً بواسطة ${seatSnap.data()?.name || 'مستخدم آخر'}.`,
      };
    }

    // If the user is already sitting on this exact seat, just refresh mutable state preserving joinedAt
    if (seatSnap.exists() && seatSnap.data()?.uid === params.uid) {
      const updatePayload: Record<string, unknown> = {
        name: params.name.trim().slice(0, 80) || 'مستخدم',
        muted: Boolean(params.muted),
        updatedAt: serverTimestamp(),
      };
      if (params.accountId && /^[0-9]{6,8}$/.test(params.accountId)) {
        updatePayload.accountId = params.accountId;
      }
      if (params.avatar && params.avatar.length <= 1000) {
        updatePayload.avatar = params.avatar;
      }
      await updateDoc(seatRef, updatePayload);
      return { ok: true };
    }

    const batch = writeBatch(db);

    // Auto-create personal room document atomically if the user entered "غرفتي" (roomId === uid)
    if (!roomSnap.exists()) {
      if (roomId !== params.uid) {
        return {
          ok: false,
          message: 'هذه الغرفة غير مسجلة في قاعدة البيانات بعد — أعد الدخول أو أنشئ غرفة جديدة.',
        };
      }
      const country =
        params.roomMeta?.country &&
        params.roomMeta.country.length >= 2 &&
        params.roomMeta.country.length <= 4
          ? params.roomMeta.country
          : 'DZ';
      const title =
        (params.roomMeta?.title || 'غرفة لمتنا الملكية').trim().slice(0, 80) ||
        'غرفة لمتنا الملكية';
      batch.set(roomRef, {
        id: roomId,
        title,
        hostId: params.uid,
        hostName: params.name.trim().slice(0, 80) || 'مستخدم',
        country,
        category: 'Party',
        listeners: 1,
        theme: 'violet',
        tag: 'مجلس صوتي',
        isLocked: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Remove previous seat only if it actually belongs to this user
    if (
      params.previousSeatNum &&
      params.previousSeatNum >= 1 &&
      params.previousSeatNum <= 30 &&
      params.previousSeatNum !== seatNum
    ) {
      const prevRef = doc(db, 'rooms', roomId, 'seats', String(Math.floor(params.previousSeatNum)));
      const prevSnap = await getDoc(prevRef);
      if (prevSnap.exists() && prevSnap.data()?.uid === params.uid) {
        batch.delete(prevRef);
      }
    }

    const payload: Record<string, unknown> = {
      seatNum,
      uid: params.uid,
      name: params.name.trim().slice(0, 80) || 'مستخدم',
      muted: Boolean(params.muted),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.accountId && /^[0-9]{6,8}$/.test(params.accountId)) {
      payload.accountId = params.accountId;
    }
    if (params.avatar && params.avatar.length <= 1000) {
      payload.avatar = params.avatar;
    }
    batch.set(seatRef, payload);

    await batch.commit();
    return { ok: true };
  } catch (err) {
    console.warn('takeRoomSeatInFirestore failed:', err);
    return { ok: false, message: 'تعذر الجلوس على الميكروفون — تحقق من الاتصال وصلاحيات الغرفة' };
  }
}

export async function leaveRoomSeatInFirestore(roomId: string, seatNum: number): Promise<void> {
  if (!roomId || roomId === '__default__' || seatNum < 1 || seatNum > 30) return;
  try {
    await deleteDoc(doc(db, 'rooms', roomId, 'seats', String(Math.floor(seatNum))));
  } catch (err) {
    console.warn('leaveRoomSeatInFirestore failed:', err);
  }
}

export async function updateRoomSeatStateInFirestore(
  roomId: string,
  seatNum: number,
  patch: { muted?: boolean; reaction?: string | null },
): Promise<void> {
  if (!roomId || roomId === '__default__' || seatNum < 1 || seatNum > 30) return;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof patch.muted === 'boolean') clean.muted = patch.muted;
  if (patch.reaction === null) {
    // Firestore rule allows omitting reaction via clean string or empty string
    clean.reaction = '';
  } else if (typeof patch.reaction === 'string') {
    clean.reaction = patch.reaction.slice(0, 24);
  }
  try {
    await updateDoc(doc(db, 'rooms', roomId, 'seats', String(Math.floor(seatNum))), clean);
  } catch {
    // Ignore transient update failure if user already stepped down
  }
}

// ============================================================================
// LUCKY GIFTS CONFIG, WINNERS LOG & ATOMIC SETTLEMENT
// ============================================================================

export interface LuckyWinnerDoc {
  drawId: string;
  requestId: string;
  roomId: string;
  senderUid: string;
  senderName: string;
  senderAvatar?: string;
  recipientUids: string[];
  recipientNames: string[];
  recipientSeats: number[];
  giftId: string;
  giftName: string;
  unitPrice: number;
  quantity: number;
  totalCost: number;
  winRateUsed: number;
  isWin: boolean;
  multiplier: number;
  prizeCoins: number;
  netCoinsDelta: number;
  serverSignature: string;
  createdAt?: Timestamp | null;
}

export function subscribeLuckyGiftConfigFirestore(
  onData: (cfg: LuckyGiftConfig | null) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'appConfig', 'luckyGifts'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data() as {
        enabled?: boolean;
        winRatePercent?: number;
        prices?: LuckyGiftConfig['prices'];
        updatedAt?: Timestamp | null;
        updatedByUid?: string;
      };
      if (!d.prices) {
        onData(null);
        return;
      }
      onData({
        enabled: typeof d.enabled === 'boolean' ? d.enabled : true,
        winRatePercent: Number(d.winRatePercent ?? 25),
        prices: sanitizeLuckyPrices(d.prices),
        updatedAt: d.updatedAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
        updatedByUid: d.updatedByUid,
      });
    },
    () => onData(null),
  );
}

export async function saveLuckyGiftConfigFirestore(
  uid: string,
  config: Pick<LuckyGiftConfig, 'enabled' | 'winRatePercent' | 'prices'>,
): Promise<void> {
  await setDoc(doc(db, 'appConfig', 'luckyGifts'), {
    enabled: Boolean(config.enabled),
    winRatePercent: Math.max(0, Math.min(100, Number(config.winRatePercent))),
    prices: sanitizeLuckyPrices(config.prices),
    updatedByUid: uid,
    updatedAt: serverTimestamp(),
  });
}

export function subscribeLuckyWinners(
  onData: (winners: LuckyWinnerDoc[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'luckyDraws'),
    where('isWin', '==', true),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as LuckyWinnerDoc)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    () => onData([]),
  );
}

export type SettleLuckyDrawResult =
  | { ok: true; newBalance: number }
  | { ok: false; reason: 'insufficient' | 'duplicate' | 'error'; balance?: number; message: string };

/**
 * Atomically settles a server-signed Lucky Gift draw inside Firestore:
 * 1. Verifies wallet balance >= totalCost BEFORE deducting
 * 2. Writes immutable /luckyDraws/{drawId}
 * 3. Writes matching invoice (/users/{uid}/invoices/{drawId})
 * 4. Updates /users/{uid}.coins = prev + (prizeCoins - totalCost) with lastLuckyDrawId
 */
export async function settleLuckyDrawInFirestore(
  draw: LuckyDrawRecord,
): Promise<SettleLuckyDrawResult> {
  const walletRef = doc(db, 'users', draw.senderUid);
  const drawRef = doc(db, 'luckyDraws', draw.drawId);
  const invoiceRef = doc(db, 'users', draw.senderUid, 'invoices', draw.drawId);

  const uniqueRecipientUids = Array.from(
    new Set(draw.recipients.map((r) => r.uid).filter((id) => id && /^[a-zA-Z0-9_-]{1,128}$/.test(id))),
  ).slice(0, 20);
  const perRecipientDiamonds = Math.max(0, Math.floor(draw.unitPrice) * Math.floor(draw.quantity));
  const otherRecipientUids =
    perRecipientDiamonds > 0 ? uniqueRecipientUids.filter((rUid) => rUid !== draw.senderUid) : [];
  const senderIncludesSelf =
    perRecipientDiamonds > 0 && uniqueRecipientUids.includes(draw.senderUid);

  const attemptSettle = () =>
    runTransaction(db, async (tx) => {
      const [walletSnap, drawSnap, ...otherSnaps] = await Promise.all([
        tx.get(walletRef),
        tx.get(drawRef),
        ...otherRecipientUids.map((rUid) => tx.get(doc(db, 'users', rUid))),
      ]);
      if (drawSnap.exists()) {
        throw new Error('LUCKY_DUPLICATE');
      }
      if (!walletSnap.exists()) {
        throw new Error('WALLET_NOT_FOUND');
      }
      const senderData = walletSnap.data() ?? {};
      const currentCoins = Number(senderData.coins ?? 0);
      if (!Number.isFinite(currentCoins) || currentCoins < draw.totalCost) {
        const err = new Error('INSUFFICIENT_COINS') as Error & { balance?: number };
        err.balance = Math.max(0, Math.floor(currentCoins));
        throw err;
      }

      const nextCoins = Math.max(0, currentCoins + draw.netCoinsDelta);
      const recipientUids = draw.recipients.map((r) => r.uid).slice(0, 30);
      const recipientNames = draw.recipients.map((r) => r.name.slice(0, 80)).slice(0, 30);
      const recipientSeats = draw.recipients.map((r) => Math.trunc(r.seatNum)).slice(0, 30);

      const drawDoc: Record<string, unknown> = {
        drawId: draw.drawId,
        requestId: draw.requestId,
        roomId: draw.roomId,
        senderUid: draw.senderUid,
        senderName: draw.senderName.slice(0, 80),
        recipientUids,
        recipientNames,
        recipientSeats,
        giftId: draw.giftId,
        giftName: draw.giftName.slice(0, 80),
        unitPrice: draw.unitPrice,
        quantity: draw.quantity,
        totalCost: draw.totalCost,
        winRateUsed: draw.winRateUsed,
        isWin: draw.isWin,
        multiplier: draw.multiplier,
        prizeCoins: draw.prizeCoins,
        netCoinsDelta: draw.netCoinsDelta,
        serverSignature: draw.serverSignature,
        createdAt: serverTimestamp(),
      };
      if (
        draw.senderAvatar &&
        (draw.senderAvatar.startsWith('http') || draw.senderAvatar.startsWith('/')) &&
        draw.senderAvatar.length <= 1000
      ) {
        drawDoc.senderAvatar = draw.senderAvatar;
      }

      const senderUpdate: Record<string, unknown> = {
        coins: nextCoins,
        lastLuckyDrawId: draw.drawId,
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      // Credit sender if sender is also sitting on a selected mic seat (1 coin = 1 diamond)
      if (senderIncludesSelf) {
        const selfCreditId = `ldm-${draw.drawId.slice(0, 48)}-s`;
        const prevDiamonds = Math.max(0, Math.floor(Number(senderData.diamonds ?? 0)));
        senderUpdate.diamonds = prevDiamonds + perRecipientDiamonds;
        senderUpdate.lastDiamondCreditId = selfCreditId;
        tx.set(doc(db, 'giftDiamondCredits', selfCreditId), {
          creditId: selfCreditId,
          senderUid: draw.senderUid,
          senderName: draw.senderName.slice(0, 80),
          recipientUid: draw.senderUid,
          roomId: draw.roomId,
          giftId: draw.giftId,
          giftName: draw.giftName.slice(0, 80),
          unitPrice: Math.floor(draw.unitPrice),
          quantity: Math.floor(draw.quantity),
          diamondsAwarded: perRecipientDiamonds,
          sourceType: 'lucky_gift',
          drawId: draw.drawId,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(drawRef, drawDoc);
      tx.set(invoiceRef, {
        userId: draw.senderUid,
        type: draw.isWin ? 'lucky_win' : 'gift',
        title: (
          draw.isWin
            ? `فوز هدية حظ ${draw.giftName} (×${draw.multiplier}) +${draw.prizeCoins.toLocaleString('en-US')}`
            : `إرسال هدية حظ ${draw.giftName} ×${draw.quantity}`
        ).slice(0, 120),
        amountLabel:
          draw.netCoinsDelta >= 0
            ? `+${draw.netCoinsDelta.toLocaleString('en-US')}`
            : `${draw.netCoinsDelta.toLocaleString('en-US')}`,
        deltaCoins: draw.netCoinsDelta,
        status: 'completed',
        createdAt: serverTimestamp(),
      });
      tx.update(walletRef, senderUpdate);

      // Credit every other real selected mic recipient 1:1 in diamonds (1 coin = 1 diamond)
      otherRecipientUids.forEach((rUid, idx) => {
        const rSnap = otherSnaps[idx];
        if (!rSnap || !rSnap.exists()) return;
        const creditId = `ldm-${draw.drawId.slice(0, 48)}-${idx}`;
        const prevDiamonds = Math.max(0, Math.floor(Number(rSnap.data()?.diamonds ?? 0)));
        tx.set(doc(db, 'giftDiamondCredits', creditId), {
          creditId,
          senderUid: draw.senderUid,
          senderName: draw.senderName.slice(0, 80),
          recipientUid: rUid,
          roomId: draw.roomId,
          giftId: draw.giftId,
          giftName: draw.giftName.slice(0, 80),
          unitPrice: Math.floor(draw.unitPrice),
          quantity: Math.floor(draw.quantity),
          diamondsAwarded: perRecipientDiamonds,
          sourceType: 'lucky_gift',
          drawId: draw.drawId,
          createdAt: serverTimestamp(),
        });
        tx.update(doc(db, 'users', rUid), {
          diamonds: prevDiamonds + perRecipientDiamonds,
          lastDiamondCreditId: creditId,
          updatedAt: serverTimestamp(),
        });
      });

      return nextCoins;
    });

  try {
    let newBalance: number;
    try {
      newBalance = await attemptSettle();
    } catch (firstErr) {
      const firstCode = (firstErr as { code?: string })?.code;
      if (firstCode === 'aborted' || firstCode === 'unavailable') {
        newBalance = await attemptSettle();
      } else {
        throw firstErr;
      }
    }
    return { ok: true, newBalance };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code || '';
    if (msg === 'LUCKY_DUPLICATE') {
      return { ok: false, reason: 'duplicate', message: 'تم احتساب هذه الهدية مسبقاً.' };
    }
    if (msg === 'INSUFFICIENT_COINS') {
      const bal = (err as { balance?: number }).balance ?? 0;
      return {
        ok: false,
        reason: 'insufficient',
        balance: bal,
        message: 'رصيد الكونزات غير كافٍ — قم بالشحن من المحفظة',
      };
    }
    console.error('settleLuckyDrawInFirestore error:', code, err);
    return {
      ok: false,
      reason: 'error',
      message: code
        ? `تعذرت تسوية السحب (${code}) — حاول مرة أخرى.`
        : 'تعذرت تسوية نتيجة السحب حالياً — تحقق من الاتصال أو صلاحيات القواعد.',
    };
  }
}
