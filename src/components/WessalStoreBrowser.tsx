import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Coins,
  Folder,
  Gift,
  Image as ImageIcon,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  listWessalFolder,
  probeWessalCandidates,
  WESSAL_STORE_SECTIONS,
  type StoreSectionConfig,
  type WessalFolderListing,
  type WessalStorageItem,
} from '../services/wessalStorage';
import {
  formatRemainingCountdown,
  isOwnedAssetActive,
  loadUserStoreInventory,
  purchaseStoreAsset,
  equipStoreAsset,
  STORE_SECTION_PRICING,
  type EquippedStoreLoadout,
  type OwnedStoreAsset,
  type StoreCategoryId,
  type UserStoreInventory,
} from '../utils/storeInventory';
import { SvgaPlayer } from './SvgaPlayer';
import { AlphaVideoPlayer } from './AlphaVideoPlayer';
import { VoiceWaveRing } from './VoiceWaveRing';
import { AvatarCircle } from './AvatarWithFrame';

interface WessalStoreBrowserProps {
  uid: string;
  profileName: string;
  profileAvatar: string;
  coins: number;
  onSpendCoins: (amount: number, reason: string) => boolean;
  onLoadoutChange?: (loadout: EquippedStoreLoadout) => void;
  onGiftItem?: (sectionLabel: string, item: WessalStorageItem, priceCoins: number) => void;
  onToast: (msg: string) => void;
}

function cleanDisplayName(raw: string): string {
  return raw
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

/**
 * Luxury Store matching the reference video (EBB29878-...mp4):
 * - Top category tabs (Frames, Entries, Voice Waves, Relationships, Noble, Bundles, Banners, Emojis)
 * - Top Hero LIVE preview (circular profile avatar INSIDE selected Frame, transparent Alpha Entry playback, or animated Voice Wave)
 * - Compact 3-column dark rounded square card grid (zero vertical stretch, exact SVGA aspect ratio)
 * - Official pricing & expiry:
 *   • Frames:      100,000 coins / 7 days
 *   • Entries:     350,000 coins / 5 days
 *   • Voice Waves: 200,000 coins / 10 days
 * - Real countdown timer from purchase time; auto-disables/unequips on expiry.
 */
export const WessalStoreBrowser: React.FC<WessalStoreBrowserProps> = ({
  uid,
  profileName,
  profileAvatar,
  coins,
  onSpendCoins,
  onLoadoutChange,
  onGiftItem,
  onToast,
}) => {
  const [section, setSection] = useState<StoreSectionConfig>(WESSAL_STORE_SECTIONS[0]);
  const [listing, setListing] = useState<WessalFolderListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [pathStack, setPathStack] = useState<string[]>([]);
  const [selectedItem, setSelectedItem] = useState<WessalStorageItem | null>(null);
  const [previewModalItem, setPreviewModalItem] = useState<WessalStorageItem | null>(null);
  const [inventory, setInventory] = useState<UserStoreInventory>(() => loadUserStoreInventory(uid));
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick every second so countdown badges & auto-expiry update in real time
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      setInventory((prev) => {
        let expiredFound = false;
        for (const item of Object.values(prev.items)) {
          if (!isOwnedAssetActive(item, current)) {
            expiredFound = true;
            break;
          }
        }
        if (!expiredFound) return prev;
        const fresh = loadUserStoreInventory(uid);
        onLoadoutChange?.({
          frame: fresh.equipped.frame ? fresh.items[fresh.equipped.frame] ?? null : null,
          entry: fresh.equipped.entry ? fresh.items[fresh.equipped.entry] ?? null : null,
          wave: fresh.equipped.wave ? fresh.items[fresh.equipped.wave] ?? null : null,
        });
        return fresh;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [uid, onLoadoutChange]);

  useEffect(() => {
    setInventory(loadUserStoreInventory(uid));
  }, [uid]);

  const loadSection = useCallback(async (cfg: StoreSectionConfig) => {
    setLoading(true);
    setPathStack([]);
    setSelectedItem(null);
    const res = await probeWessalCandidates(cfg.candidates);
    setListing(res);
    if (res.path) setPathStack([res.path]);
    if (res.items.length > 0) setSelectedItem(res.items[0]);
    setLoading(false);
  }, []);

  const openPath = useCallback(async (fullPath: string, push = true) => {
    setLoading(true);
    const res = await listWessalFolder(fullPath);
    setListing(res);
    if (res.items.length > 0) setSelectedItem(res.items[0]);
    else setSelectedItem(null);
    if (push) {
      setPathStack((prev) => (prev[prev.length - 1] === fullPath ? prev : [...prev, fullPath]));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSection(section);
  }, [section, loadSection]);

  const pricing = STORE_SECTION_PRICING[section.id as StoreCategoryId];

  const ownedForSelected: OwnedStoreAsset | null = useMemo(() => {
    if (!selectedItem) return null;
    const found = inventory.items[selectedItem.fullPath];
    return isOwnedAssetActive(found, nowMs) ? found : null;
  }, [selectedItem, inventory, nowMs]);

  const isSelectedEquipped = useMemo(() => {
    if (!selectedItem || !ownedForSelected) return false;
    return (
      (section.id === 'frames' && inventory.equipped.frame === selectedItem.fullPath) ||
      (section.id === 'entries' && inventory.equipped.entry === selectedItem.fullPath) ||
      (section.id === 'waves' && inventory.equipped.wave === selectedItem.fullPath)
    );
  }, [selectedItem, ownedForSelected, section.id, inventory.equipped]);

  const emitLoadout = (inv: UserStoreInventory) => {
    onLoadoutChange?.({
      frame: inv.equipped.frame ? inv.items[inv.equipped.frame] ?? null : null,
      entry: inv.equipped.entry ? inv.items[inv.equipped.entry] ?? null : null,
      wave: inv.equipped.wave ? inv.items[inv.equipped.wave] ?? null : null,
    });
  };

  const handleBuy = (item: WessalStorageItem) => {
    if (coins < pricing.priceCoins) {
      onToast(`رصيد الكوينزات غير كافٍ — المطلوب ${pricing.priceCoins.toLocaleString('en-US')} كوينز`);
      return;
    }
    const ok = onSpendCoins(
      pricing.priceCoins,
      `شراء ${cleanDisplayName(item.name)} (${section.label} - ${pricing.durationLabelAr})`,
    );
    if (!ok) return;
    const { inventory: nextInv } = purchaseStoreAsset({
      uid,
      sectionId: section.id as StoreCategoryId,
      sectionLabel: section.label,
      fullPath: item.fullPath,
      name: item.name,
      url: item.url,
      kind: item.kind,
    });
    setInventory(nextInv);
    emitLoadout(nextInv);
    onToast(`تم شراء وتفعيل ${cleanDisplayName(item.name)} لمدة ${pricing.durationLabelAr}`);
  };

  const handleEquip = (item: WessalStorageItem) => {
    const nextInv = equipStoreAsset(uid, section.id as StoreCategoryId, item.fullPath);
    if (!nextInv) {
      onToast('انتهت صلاحية هذا العنصر — يرجى الشراء مجدداً لتفعيله');
      return;
    }
    setInventory(nextInv);
    emitLoadout(nextInv);
    onToast(`تم تجهيز ${cleanDisplayName(item.name)} بنجاح`);
  };

  const handleGift = (item: WessalStorageItem) => {
    if (coins < pricing.priceCoins) {
      onToast(`رصيد الكوينزات غير كافٍ للإهداء — المطلوب ${pricing.priceCoins.toLocaleString('en-US')} كوينز`);
      return;
    }
    if (onGiftItem) {
      onGiftItem(section.label, item, pricing.priceCoins);
    } else {
      const ok = onSpendCoins(
        pricing.priceCoins,
        `إهداء ${cleanDisplayName(item.name)} (${section.label})`,
      );
      if (ok) {
        onToast(`تم إهداء ${cleanDisplayName(item.name)} بنجاح`);
      }
    }
  };

  const renderAssetInline = (item: WessalStorageItem, maxWidth = 300) => {
    if (section.id === 'waves') {
      return <VoiceWaveRing url={item.url} kind={item.kind} alt={item.name} className="w-full h-full p-2" />;
    }
    if (item.kind === 'video') {
      return <AlphaVideoPlayer url={item.url} alt={item.name} maxWidth={maxWidth} className="w-full h-full" />;
    }
    if (item.kind === 'svga') {
      return <SvgaPlayer url={item.url} alt={item.name} className="w-full h-full" />;
    }
    if (item.kind === 'image') {
      return (
        <img
          src={item.url}
          alt={item.name}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-full w-auto h-auto object-contain"
        />
      );
    }
    return <ImageIcon className="w-8 h-8 text-white/40" />;
  };

  return (
    <section className="mt-6 rounded-3xl border border-[#FFD700]/30 bg-gradient-to-b from-[#1E0C3B] via-[#140829] to-[#0D051B] overflow-hidden shadow-2xl">
      {/* Header + Balance */}
      <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-5 h-5 text-[#FFD700]" />
          <div>
            <h2 className="text-base font-extrabold text-[#FFE066]">المتجر الملكي</h2>
            <p className="text-[11px] text-purple-200/70">
              معاينة مباشرة على البروفايل · عدّاد صلاحية حقيقي · تشغيل شفاف بدون روابط خارجية
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-black/45 border border-[#FFD700]/35 px-3 py-1.5 text-xs font-extrabold text-[#FACC15] tabular-nums">
            <Coins className="w-3.5 h-3.5" />
            <span>{coins.toLocaleString('en-US')}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              pathStack.length > 0
                ? void openPath(pathStack[pathStack.length - 1], false)
                : void loadSection(section)
            }
            aria-label="تحديث"
            className="w-8 h-8 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 flex items-center justify-center text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Category Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar px-4 py-3 border-b border-white/[0.06]">
        {WESSAL_STORE_SECTIONS.map((sec) => {
          const active = section.id === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => setSection(sec)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold shrink-0 whitespace-nowrap cursor-pointer border transition-all ${
                active
                  ? 'bg-gradient-to-l from-[#F59E0B] via-[#D97706] to-[#B45309] border-[#FEF08A] text-white shadow-[0_0_12px_rgba(245,158,11,0.45)]'
                  : 'bg-white/5 border-white/10 text-purple-100/80 hover:text-white hover:bg-white/10'
              }`}
            >
              {sec.label}
            </button>
          );
        })}
      </div>

      {/* Hero Live Preview Banner (Reference Video Style: avatar inside frame!) */}
      <div className="relative px-4 py-5 bg-[radial-gradient(circle_at_50%_40%,rgba(168,85,247,0.3),rgba(20,8,41,0.92))] border-b border-white/[0.07] flex flex-col items-center justify-center min-h-[210px]">
        <div className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-black/45 border border-[#FFD700]/30 px-2.5 py-1 text-[10px] font-bold text-[#FFE066]">
          <Sparkles className="w-3 h-3" />
          <span>
            {pricing.priceCoins.toLocaleString('en-US')} كوينز / {pricing.durationLabelAr}
          </span>
        </div>

        {selectedItem ? (
          <>
            {section.id === 'frames' ? (
              <div className="relative w-36 h-36 sm:w-40 sm:h-40 flex items-center justify-center">
                <AvatarCircle
                  src={profileAvatar}
                  alt={profileName}
                  initials={profileName[0]}
                  sizeClass="w-[68%] h-[68%]"
                  ringClass="border-2 border-white/70"
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  {renderAssetInline(selectedItem, 320)}
                </div>
              </div>
            ) : section.id === 'waves' ? (
              <div className="relative w-36 h-36 sm:w-40 sm:h-40 flex items-center justify-center">
                <AvatarCircle
                  src={profileAvatar}
                  alt={profileName}
                  initials={profileName[0]}
                  sizeClass="w-[54%] h-[54%]"
                  ringClass="border-2 border-cyan-300/70"
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  {renderAssetInline(selectedItem, 320)}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPreviewModalItem(selectedItem)}
                className="relative w-40 h-40 sm:w-44 sm:h-44 flex items-center justify-center cursor-pointer"
                aria-label="تكبير المعاينة"
              >
                {renderAssetInline(selectedItem, 380)}
              </button>
            )}

            <p className="mt-2 text-sm font-extrabold text-white text-center max-w-xs truncate">
              {cleanDisplayName(selectedItem.name)}
            </p>
            {ownedForSelected ? (
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 tabular-nums">
                <Clock className="w-3 h-3" />
                <span>المتبقي: {formatRemainingCountdown(ownedForSelected.expiresAt, nowMs)}</span>
              </p>
            ) : (
              <p className="mt-0.5 text-[11px] text-purple-200/70">
                يبدأ احتساب الصلاحية ({pricing.durationLabelAr}) لحظة الشراء مباشرة
              </p>
            )}
          </>
        ) : (
          <div className="relative w-28 h-28 flex items-center justify-center opacity-70">
            <AvatarCircle
              src={profileAvatar}
              alt={profileName}
              initials={profileName[0]}
              sizeClass="w-24 h-24"
              ringClass="border-2 border-[#FFD700]/45"
            />
          </div>
        )}
      </div>

      {/* Automatic Subfolder Breadcrumbs */}
      {pathStack.length > 1 && (
        <div className="px-4 pt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-purple-200/80">
          <span>{section.label}</span>
          {pathStack.map((seg, idx) => (
            <React.Fragment key={seg}>
              <ArrowRight className="w-3 h-3 text-white/30" />
              <button
                type="button"
                onClick={() => {
                  setPathStack(pathStack.slice(0, idx + 1));
                  void openPath(seg, false);
                }}
                className="font-semibold text-amber-300 hover:underline cursor-pointer"
                dir="auto"
              >
                {idx === 0 ? 'الرئيسية' : seg.split('/').pop()}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Grid Body */}
      <div className="p-4">
        {loading && (
          <div className="grid grid-cols-3 gap-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="aspect-square rounded-2xl bg-white/5 animate-pulse" />
            ))}
          </div>
        )}

        {!loading && listing && listing.status !== 'ok' && (
          <div className="rounded-2xl border border-amber-300/25 bg-black/30 p-5 text-center text-xs text-purple-100/85 space-y-2.5">
            <p className="font-bold text-amber-200">
              {listing.status === 'unauthorized'
                ? 'يلزم تسجيل الدخول لعرض عناصر هذا القسم تلقائياً.'
                : 'لا توجد عناصر متاحة في هذا القسم حالياً.'}
            </p>
            <button
              type="button"
              onClick={() => void loadSection(section)}
              className="px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        {!loading && listing && listing.folders.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-4">
            {listing.folders.map((folder) => (
              <button
                key={folder.fullPath}
                type="button"
                onClick={() => void openPath(folder.fullPath, true)}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 hover:border-[#FFD700]/50 p-3 text-right cursor-pointer"
              >
                <Folder className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="text-xs font-bold text-white truncate" dir="auto">{folder.name}</span>
              </button>
            ))}
          </div>
        )}

        {!loading && listing && listing.items.length > 0 && (
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            {listing.items.map((item) => {
              const isSelected = selectedItem?.fullPath === item.fullPath;
              const owned = isOwnedAssetActive(inventory.items[item.fullPath], nowMs)
                ? inventory.items[item.fullPath]
                : null;
              const equipped =
                owned &&
                ((section.id === 'frames' && inventory.equipped.frame === item.fullPath) ||
                  (section.id === 'entries' && inventory.equipped.entry === item.fullPath) ||
                  (section.id === 'waves' && inventory.equipped.wave === item.fullPath));

              return (
                <button
                  key={item.fullPath}
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  onDoubleClick={() => setPreviewModalItem(item)}
                  className={`group relative rounded-2xl overflow-hidden flex flex-col text-center cursor-pointer transition-all border ${
                    isSelected
                      ? 'bg-[#2B1454] border-[#FFD700] shadow-[0_0_16px_rgba(255,215,0,0.3)]'
                      : 'bg-[#1A0D35] border-white/10 hover:border-[#FFD700]/45'
                  }`}
                >
                  {/* Top Badge */}
                  <span
                    className={`absolute top-1.5 right-1.5 z-10 px-1.5 py-0.5 rounded-md text-[9px] font-extrabold ${
                      equipped
                        ? 'bg-emerald-500 text-white'
                        : owned
                          ? 'bg-purple-500 text-white'
                          : 'bg-amber-500/90 text-slate-950'
                    }`}
                  >
                    {equipped ? 'مجهّز' : owned ? 'مملوك' : section.id === 'entries' ? 'شفاف' : section.id === 'waves' ? 'متحرك' : 'Limit'}
                  </span>

                  {/* Locked Aspect-Square Preview Container (Fixes Tall Card Stretch!) */}
                  <div className="relative w-full aspect-square bg-black/35 flex items-center justify-center p-2 overflow-hidden shrink-0">
                    {renderAssetInline(item, 200)}
                  </div>

                  {/* Compact Meta */}
                  <div className="px-2 py-2 space-y-0.5 w-full">
                    <p className="text-[11px] font-bold text-white truncate">
                      {cleanDisplayName(item.name)}
                    </p>
                    {owned ? (
                      <p className="text-[9px] font-bold text-emerald-300 tabular-nums truncate">
                        {formatRemainingCountdown(owned.expiresAt, nowMs)}
                      </p>
                    ) : (
                      <p className="text-[10px] font-extrabold text-[#FACC15] tabular-nums truncate">
                        {pricing.priceCoins.toLocaleString('en-US')}
                        <span className="text-[9px] text-purple-200/70 font-semibold"> /{pricing.durationLabelAr}</span>
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Sticky Purchase / Equip / Gift Action Bar (Video Reference Layout!) */}
      {selectedItem && (
        <div className="sticky bottom-0 z-20 px-4 py-3 bg-[#100622]/95 backdrop-blur-md border-t border-[#FFD700]/30 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-white truncate">
              {cleanDisplayName(selectedItem.name)}
            </p>
            <p className="text-[11px] font-bold text-[#FACC15] tabular-nums">
              {ownedForSelected
                ? `متبقٍ: ${formatRemainingCountdown(ownedForSelected.expiresAt, nowMs)}`
                : `${pricing.priceCoins.toLocaleString('en-US')} كوينز · ${pricing.durationLabelAr}`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleGift(selectedItem)}
              className="h-9 px-3.5 rounded-full bg-purple-600/80 hover:bg-purple-500 border border-purple-300/35 text-xs font-extrabold text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <Gift className="w-3.5 h-3.5" />
              <span>إهداء</span>
            </button>

            {ownedForSelected ? (
              <button
                type="button"
                onClick={() => handleEquip(selectedItem)}
                className={`h-9 px-4 rounded-full text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                  isSelectedEquipped
                    ? 'bg-emerald-600/85 text-white border border-emerald-300/40'
                    : 'bg-gradient-to-l from-[#FFD700] to-[#D97706] text-[#1A0826]'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSelectedEquipped ? 'مجهّز الآن' : 'تجهيز'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleBuy(selectedItem)}
                className="h-9 px-5 rounded-full bg-gradient-to-l from-[#FDE68A] via-[#F59E0B] to-[#D97706] text-[#2A1002] text-xs font-extrabold cursor-pointer hover:brightness-105"
              >
                شراء
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full Inline Preview Modal (Zero External Links) */}
      {previewModalItem && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewModalItem(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#1A0D33] border border-[#FFD700]/45 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#FFE066] truncate">
                {cleanDisplayName(previewModalItem.name)}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewModalItem(null)}
                aria-label="إغلاق المعاينة"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative aspect-square w-full rounded-2xl bg-[radial-gradient(circle_at_center,rgba(126,34,206,0.22),rgba(0,0,0,0.85))] border border-white/10 flex items-center justify-center p-3 overflow-hidden">
              {renderAssetInline(previewModalItem, 460)}
            </div>
            <button
              type="button"
              onClick={() => setPreviewModalItem(null)}
              className="w-full h-10 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
