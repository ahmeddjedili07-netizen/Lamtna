import type { WessalAssetKind } from '../services/wessalStorage';

export type StoreCategoryId =
  | 'frames'
  | 'entries'
  | 'relationships'
  | 'waves'
  | 'noble'
  | 'bundles'
  | 'banners'
  | 'emojis';

export interface StorePricingRule {
  priceCoins: number;
  durationDays: number;
  durationLabelAr: string;
}

/**
 * Official pricing & expiration rules requested by the owner:
 * - Frames:      100,000 coins / 7 days
 * - Entries:     350,000 coins / 5 days
 * - Voice Waves: 200,000 coins / 10 days
 */
export const STORE_SECTION_PRICING: Record<StoreCategoryId, StorePricingRule> = {
  frames: { priceCoins: 100_000, durationDays: 7, durationLabelAr: '7 أيام' },
  entries: { priceCoins: 350_000, durationDays: 5, durationLabelAr: '5 أيام' },
  waves: { priceCoins: 200_000, durationDays: 10, durationLabelAr: '10 أيام' },
  relationships: { priceCoins: 150_000, durationDays: 7, durationLabelAr: '7 أيام' },
  noble: { priceCoins: 300_000, durationDays: 30, durationLabelAr: '30 يومًا' },
  bundles: { priceCoins: 250_000, durationDays: 14, durationLabelAr: '14 يومًا' },
  banners: { priceCoins: 120_000, durationDays: 7, durationLabelAr: '7 أيام' },
  emojis: { priceCoins: 50_000, durationDays: 7, durationLabelAr: '7 أيام' },
};

export interface OwnedStoreAsset {
  fullPath: string;
  name: string;
  url: string;
  kind: WessalAssetKind;
  sectionId: StoreCategoryId;
  sectionLabel: string;
  priceCoins: number;
  durationDays: number;
  purchasedAt: number; // ms timestamp
  expiresAt: number; // ms timestamp
}

export interface EquippedStoreLoadout {
  frame: OwnedStoreAsset | null;
  entry: OwnedStoreAsset | null;
  wave: OwnedStoreAsset | null;
}

export interface UserStoreInventory {
  items: Record<string, OwnedStoreAsset>;
  equipped: {
    frame?: string | null;
    entry?: string | null;
    wave?: string | null;
  };
}

const MS_PER_DAY = 86_400_000;
const STORAGE_PREFIX = 'lamtna_store_inventory_v2_';

function getStorageKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid || 'guest'}`;
}

export function isOwnedAssetActive(asset: OwnedStoreAsset | undefined | null, now = Date.now()): asset is OwnedStoreAsset {
  if (!asset) return false;
  return Number.isFinite(asset.expiresAt) && asset.expiresAt > now;
}

export function loadUserStoreInventory(uid: string): UserStoreInventory {
  try {
    const raw = window.localStorage.getItem(getStorageKey(uid));
    if (!raw) return { items: {}, equipped: {} };
    const parsed = JSON.parse(raw) as Partial<UserStoreInventory>;
    const now = Date.now();
    const activeItems: Record<string, OwnedStoreAsset> = {};
    let changed = false;

    if (parsed.items && typeof parsed.items === 'object') {
      for (const [k, item] of Object.entries(parsed.items)) {
        if (item && typeof item === 'object' && isOwnedAssetActive(item, now)) {
          activeItems[k] = item;
        } else {
          changed = true;
        }
      }
    }

    const eq = parsed.equipped && typeof parsed.equipped === 'object' ? { ...parsed.equipped } : {};
    if (eq.frame && !activeItems[eq.frame]) {
      eq.frame = null;
      changed = true;
    }
    if (eq.entry && !activeItems[eq.entry]) {
      eq.entry = null;
      changed = true;
    }
    if (eq.wave && !activeItems[eq.wave]) {
      eq.wave = null;
      changed = true;
    }

    const cleaned: UserStoreInventory = { items: activeItems, equipped: eq };
    if (changed) {
      saveUserStoreInventory(uid, cleaned);
    }
    return cleaned;
  } catch {
    return { items: {}, equipped: {} };
  }
}

export function saveUserStoreInventory(uid: string, inv: UserStoreInventory): void {
  try {
    window.localStorage.setItem(getStorageKey(uid), JSON.stringify(inv));
  } catch {
    // Ignore storage quota issues
  }
}

export function purchaseStoreAsset(params: {
  uid: string;
  sectionId: StoreCategoryId;
  sectionLabel: string;
  fullPath: string;
  name: string;
  url: string;
  kind: WessalAssetKind;
}): { inventory: UserStoreInventory; asset: OwnedStoreAsset } {
  const pricing = STORE_SECTION_PRICING[params.sectionId];
  const now = Date.now();
  const inv = loadUserStoreInventory(params.uid);
  const existing = inv.items[params.fullPath];
  const startBase = isOwnedAssetActive(existing, now) ? existing.expiresAt : now;
  const asset: OwnedStoreAsset = {
    fullPath: params.fullPath,
    name: params.name,
    url: params.url,
    kind: params.kind,
    sectionId: params.sectionId,
    sectionLabel: params.sectionLabel,
    priceCoins: pricing.priceCoins,
    durationDays: pricing.durationDays,
    purchasedAt: existing && isOwnedAssetActive(existing, now) ? existing.purchasedAt : now,
    expiresAt: startBase + pricing.durationDays * MS_PER_DAY,
  };

  const next: UserStoreInventory = {
    items: { ...inv.items, [params.fullPath]: asset },
    equipped: {
      ...inv.equipped,
      ...(params.sectionId === 'frames' ? { frame: params.fullPath } : {}),
      ...(params.sectionId === 'entries' ? { entry: params.fullPath } : {}),
      ...(params.sectionId === 'waves' ? { wave: params.fullPath } : {}),
    },
  };
  saveUserStoreInventory(params.uid, next);
  return { inventory: next, asset };
}

export function equipStoreAsset(
  uid: string,
  sectionId: StoreCategoryId,
  fullPath: string,
): UserStoreInventory | null {
  const inv = loadUserStoreInventory(uid);
  if (!isOwnedAssetActive(inv.items[fullPath])) return null;
  const next: UserStoreInventory = {
    items: inv.items,
    equipped: {
      ...inv.equipped,
      ...(sectionId === 'frames' ? { frame: fullPath } : {}),
      ...(sectionId === 'entries' ? { entry: fullPath } : {}),
      ...(sectionId === 'waves' ? { wave: fullPath } : {}),
    },
  };
  saveUserStoreInventory(uid, next);
  return next;
}

export function getEquippedStoreLoadout(uid: string): EquippedStoreLoadout {
  const inv = loadUserStoreInventory(uid);
  const now = Date.now();
  return {
    frame: inv.equipped.frame && isOwnedAssetActive(inv.items[inv.equipped.frame], now) ? inv.items[inv.equipped.frame] : null,
    entry: inv.equipped.entry && isOwnedAssetActive(inv.items[inv.equipped.entry], now) ? inv.items[inv.equipped.entry] : null,
    wave: inv.equipped.wave && isOwnedAssetActive(inv.items[inv.equipped.wave], now) ? inv.items[inv.equipped.wave] : null,
  };
}

export function formatRemainingCountdown(expiresAt: number, now = Date.now()): string {
  const diff = expiresAt - now;
  if (diff <= 0) return 'منتهي';
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}ي ${String(hours).padStart(2, '0')}س ${String(mins).padStart(2, '0')}د`;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
