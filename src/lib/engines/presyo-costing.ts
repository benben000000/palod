import { formatPhpAscii } from './centavos';
import type { TaxRegime } from './vat-pnl';
import { toManilaDateString } from '@/lib/time';

export type SalesChannelCode = 'WALK_IN' | 'SHOPEE' | 'TIKTOK' | 'LAZADA' | 'GRABFOOD';

export interface ChannelFeeProfile {
  channel: SalesChannelCode;
  commission_bps: number; // e.g., Shopee/TikTok 550 = 5.5%, GrabFood 2800 = 28%
  transaction_fee_bps: number; // Shopee/TikTok 224 = 2.24% VAT-inc
  shipping_program_bps: number; // Free shipping / FSS ~500-550 bps
  affiliate_bps: number;
  flat_opf_centavos: number; // Shopee PHP 5.00 Order Processing Fee = 500 centavos
  rts_shrinkage_bps: number; // Returned/damaged parcel drag
}

export const DEFAULT_PH_CHANNEL_PROFILES: Record<SalesChannelCode, ChannelFeeProfile> = {
  WALK_IN: {
    channel: 'WALK_IN',
    commission_bps: 0,
    transaction_fee_bps: 0,
    shipping_program_bps: 0,
    affiliate_bps: 0,
    flat_opf_centavos: 0,
    rts_shrinkage_bps: 0,
  },
  SHOPEE: {
    channel: 'SHOPEE',
    commission_bps: 600,
    transaction_fee_bps: 224,
    shipping_program_bps: 550,
    affiliate_bps: 500,
    flat_opf_centavos: 500,
    rts_shrinkage_bps: 200,
  },
  TIKTOK: {
    channel: 'TIKTOK',
    commission_bps: 550,
    transaction_fee_bps: 224,
    shipping_program_bps: 550,
    affiliate_bps: 800,
    flat_opf_centavos: 500,
    rts_shrinkage_bps: 250,
  },
  LAZADA: {
    channel: 'LAZADA',
    commission_bps: 550,
    transaction_fee_bps: 224,
    shipping_program_bps: 500,
    affiliate_bps: 300,
    flat_opf_centavos: 500,
    rts_shrinkage_bps: 150,
  },
  GRABFOOD: {
    channel: 'GRABFOOD',
    commission_bps: 2800,
    transaction_fee_bps: 0,
    shipping_program_bps: 0,
    affiliate_bps: 0,
    flat_opf_centavos: 0,
    rts_shrinkage_bps: 100,
  },
};

export interface PresyoBomInputItem {
  id?: string;
  sku_or_dish_name: string;
  ingredient_summary: string;
  ap_raw_cost_centavos: number;
  yield_pct: number; // 1..100
  packaging_centavos: number;
  q_factor_centavos?: number;
  current_selling_price_centavos: number;
  target_net_margin_pct?: number; // default 25
  previous_ap_cost_centavos?: number;
  affiliate_bps_override?: number;
  needs_review?: boolean;
}

export interface PresyoComputedBomItem {
  id: string;
  sku_or_dish_name: string;
  ingredient_summary: string;
  ap_raw_cost_centavos: number;
  yield_pct: number;
  ep_true_cost_centavos: number;
  packaging_centavos: number;
  q_factor_centavos: number;
  total_unit_bom_centavos: number;
  current_selling_price_centavos: number;
  target_net_margin_pct: number;
  walkin_srp_centavos: number;
  shopee_srp_centavos: number;
  tiktok_srp_centavos: number;
  grabfood_srp_centavos: number;
  net_profit_at_current_centavos: number;
  max_safe_voucher_centavos: number;
  live_floor_price_centavos: number;
  margin_bleed_alert: boolean;
  price_spike_alert: boolean;
  promo_bundle_copy: string;
  live_host_cue: string;
  needs_review: boolean;
  include_in_menu: boolean;
}

export interface BirAnnexASwornDeclarationData {
  seller_registered_name: string;
  business_address: string;
  tin: string;
  taxable_period: string;
  marketplaces_listed: string[];
  annual_gross_remittances_centavos: number;
  exempt_under_500k: boolean;
  execution_date: string;
  dst_amount_php: string;
}

export interface PresyoDeliverables {
  generated_at_manila: string;
  primary_channel: SalesChannelCode;
  tax_regime: TaxRegime;
  margin_bleed_count: number;
  price_spike_count: number;
  total_monthly_leak_estimate_centavos: number;
  annex_a_sworn_declaration: BirAnnexASwornDeclarationData;
  items: PresyoComputedBomItem[];
}

export function computeTrueEpCostCentavos(apCostCentavos: number, yieldPct: number): number {
  const safeYield = Math.max(1, Math.min(100, Math.trunc(yieldPct)));
  return Math.round((Math.max(0, Math.trunc(apCostCentavos)) * 100) / safeYield);
}

/**
 * Computes exact net centavo profit at a given gross SRP on a specific channel + PH tax regime.
 */
export function computeChannelNetProfitCentavos(params: {
  sellingPriceCentavos: number;
  unitBomCentavos: number;
  profile: ChannelFeeProfile;
  taxRegime: TaxRegime;
  ytdMarketplaceGrossCentavos: number;
  affiliateBpsOverride?: number;
}): {
  platformFeeCentavos: number;
  taxBurnCentavos: number;
  cwtWithheldCentavos: number;
  netProfitCentavos: number;
} {
  const price = Math.max(0, Math.trunc(params.sellingPriceCentavos));
  const affBps = params.affiliateBpsOverride ?? params.profile.affiliate_bps;
  const pctFeeRate =
    (params.profile.commission_bps +
      params.profile.transaction_fee_bps +
      params.profile.shipping_program_bps +
      affBps +
      params.profile.rts_shrinkage_bps) /
    10000;

  const grossFee = Math.round(price * pctFeeRate) + params.profile.flat_opf_centavos;

  // Tax treatment:
  // - VAT_12: Output VAT = 12/112 of selling price, MINUS Input VAT embedded in VAT-inclusive platform fees (12/112 of fees)
  // - NON_VAT_8: 8% flat tax applied on 100% of gross selling price (not net payout!), NO Input VAT reclaim on fees
  // - NON_VAT_PERCENTAGE: 3% Percentage Tax on gross selling price
  let taxBurn = 0;
  if (params.taxRegime === 'VAT_12') {
    const outVat = Math.round((price * 12) / 112);
    const feeInputVatCredit = Math.round((grossFee * 12) / 112);
    taxBurn = Math.max(0, outVat - feeInputVatCredit);
  } else if (params.taxRegime === 'NON_VAT_8') {
    taxBurn = Math.round(price * 0.08);
  } else {
    taxBurn = Math.round(price * 0.03);
  }

  // RR 16-2023 / RR 15-2024: 1% CWT on 1/2 gross remittance = 0.5% effective only when cumulative > PHP 500,000
  const cwtWithheld =
    params.profile.channel !== 'WALK_IN' && params.ytdMarketplaceGrossCentavos > 50_000_000
      ? Math.round(price * 0.005)
      : 0;

  const netProfit = price - params.unitBomCentavos - grossFee - taxBurn;
  return {
    platformFeeCentavos: grossFee,
    taxBurnCentavos: taxBurn,
    cwtWithheldCentavos: cwtWithheld,
    netProfitCentavos: netProfit,
  };
}

/**
 * Algebraic reverse-pricer solving minimum SRP in centavos for target net margin %.
 */
export function solveRecommendedChannelSrpCentavos(params: {
  unitBomCentavos: number;
  targetNetMarginPct: number;
  profile: ChannelFeeProfile;
  taxRegime: TaxRegime;
  affiliateBpsOverride?: number;
}): number {
  const affBps = params.affiliateBpsOverride ?? params.profile.affiliate_bps;
  const rawFeeRate =
    (params.profile.commission_bps +
      params.profile.transaction_fee_bps +
      params.profile.shipping_program_bps +
      affBps +
      params.profile.rts_shrinkage_bps) /
    10000;

  const effectiveFeeRate =
    params.taxRegime === 'VAT_12' ? rawFeeRate * (1 - 12 / 112) : rawFeeRate;
  const effectiveTaxRate =
    params.taxRegime === 'VAT_12' ? 12 / 112 : params.taxRegime === 'NON_VAT_8' ? 0.08 : 0.03;
  const marginRate = Math.min(0.6, Math.max(0.05, params.targetNetMarginPct / 100));

  const denom = Math.max(0.12, 1 - effectiveFeeRate - effectiveTaxRate - marginRate);
  const numerator = params.unitBomCentavos + params.profile.flat_opf_centavos;
  const exact = Math.ceil(numerator / denom);
  // Round up cleanly to nearest 100 centavos (whole peso)
  return Math.ceil(exact / 100) * 100;
}

export function computePresyoDeliverables(params: {
  businessName: string;
  businessAddress?: string;
  tin?: string | null;
  taxRegime: TaxRegime;
  ytdGrossSalesCentavos: number;
  primaryChannel?: SalesChannelCode;
  activeMarketplaces?: string[];
  referenceDate?: string;
  items: readonly PresyoBomInputItem[];
}): PresyoDeliverables {
  const refDate = params.referenceDate ?? toManilaDateString();
  const primaryChannel = params.primaryChannel ?? 'SHOPEE';
  const primaryProfile = DEFAULT_PH_CHANNEL_PROFILES[primaryChannel];
  const outItems: PresyoComputedBomItem[] = [];
  let bleedCount = 0;
  let spikeCount = 0;
  let totalBleedDrag = 0;

  for (let idx = 0; idx < params.items.length; idx++) {
    const raw = params.items[idx];
    const yieldPct = Math.max(1, Math.min(100, Math.trunc(raw.yield_pct || 100)));
    const epCost = computeTrueEpCostCentavos(raw.ap_raw_cost_centavos, yieldPct);
    const pkg = Math.max(0, Math.trunc(raw.packaging_centavos));
    const qFactor = Math.max(0, Math.trunc(raw.q_factor_centavos ?? Math.round(epCost * 0.03)));
    const totalBom = epCost + pkg + qFactor;
    const targetMargin = Math.max(5, Math.min(60, Math.trunc(raw.target_net_margin_pct ?? 25)));

    const walkinSrp = solveRecommendedChannelSrpCentavos({
      unitBomCentavos: totalBom,
      targetNetMarginPct: targetMargin,
      profile: DEFAULT_PH_CHANNEL_PROFILES.WALK_IN,
      taxRegime: params.taxRegime,
    });
    const shopeeSrp = solveRecommendedChannelSrpCentavos({
      unitBomCentavos: totalBom,
      targetNetMarginPct: targetMargin,
      profile: DEFAULT_PH_CHANNEL_PROFILES.SHOPEE,
      taxRegime: params.taxRegime,
      affiliateBpsOverride: raw.affiliate_bps_override,
    });
    const tiktokSrp = solveRecommendedChannelSrpCentavos({
      unitBomCentavos: totalBom,
      targetNetMarginPct: targetMargin,
      profile: DEFAULT_PH_CHANNEL_PROFILES.TIKTOK,
      taxRegime: params.taxRegime,
      affiliateBpsOverride: raw.affiliate_bps_override,
    });
    const grabSrp = solveRecommendedChannelSrpCentavos({
      unitBomCentavos: totalBom,
      targetNetMarginPct: targetMargin,
      profile: DEFAULT_PH_CHANNEL_PROFILES.GRABFOOD,
      taxRegime: params.taxRegime,
    });

    const curCheck = computeChannelNetProfitCentavos({
      sellingPriceCentavos: raw.current_selling_price_centavos,
      unitBomCentavos: totalBom,
      profile: primaryProfile,
      taxRegime: params.taxRegime,
      ytdMarketplaceGrossCentavos: params.ytdGrossSalesCentavos,
      affiliateBpsOverride: raw.affiliate_bps_override,
    });

    // Breakeven floor (5% bare survival margin) on primary channel
    const floorPrice = solveRecommendedChannelSrpCentavos({
      unitBomCentavos: totalBom,
      targetNetMarginPct: 5,
      profile: primaryProfile,
      taxRegime: params.taxRegime,
      affiliateBpsOverride: raw.affiliate_bps_override,
    });

    const isBleed = curCheck.netProfitCentavos <= 0;
    const isSpike =
      Boolean(raw.previous_ap_cost_centavos) &&
      raw.ap_raw_cost_centavos > Math.round((raw.previous_ap_cost_centavos ?? 0) * 1.1);
    if (isBleed) {
      bleedCount += 1;
      totalBleedDrag += Math.abs(curCheck.netProfitCentavos) * 30;
    }
    if (isSpike) spikeCount += 1;

    const maxSafeVoucher = Math.max(0, raw.current_selling_price_centavos - floorPrice);
    const activeRecommended =
      primaryChannel === 'GRABFOOD'
        ? grabSrp
        : primaryChannel === 'TIKTOK'
          ? tiktokSrp
          : primaryChannel === 'WALK_IN'
            ? walkinSrp
            : shopeeSrp;

    const bundleTwoSafe = activeRecommended * 2 - Math.min(maxSafeVoucher, 1000);
    const promoCopy = isBleed
      ? `[PRICE RAISE REQUIRED -> ${formatPhpAscii(activeRecommended)}] Current ${formatPhpAscii(raw.current_selling_price_centavos)} bleeds ${formatPhpAscii(Math.abs(curCheck.netProfitCentavos))}/order on ${primaryChannel}. Lock Buy-2 Bundle at ${formatPhpAscii(bundleTwoSafe)}.`
      : `Buy-2 Bundle at ${formatPhpAscii(bundleTwoSafe)} · Max Safe Voucher ${formatPhpAscii(maxSafeVoucher)} (keeps >= 5% net profit on ${primaryChannel}).`;

    const liveCue = `SKU: ${raw.sku_or_dish_name} | FLOOR PRICE: ${formatPhpAscii(floorPrice)} | TARGET SRP (${targetMargin}%): ${formatPhpAscii(activeRecommended)} | MAX DISCOUNT: ${formatPhpAscii(maxSafeVoucher)} — Do NOT stack platform flash voucher below floor.`;

    outItems.push({
      id: raw.id ?? `bom-${idx + 1}`,
      sku_or_dish_name: raw.sku_or_dish_name,
      ingredient_summary: raw.ingredient_summary,
      ap_raw_cost_centavos: Math.trunc(raw.ap_raw_cost_centavos),
      yield_pct: yieldPct,
      ep_true_cost_centavos: epCost,
      packaging_centavos: pkg,
      q_factor_centavos: qFactor,
      total_unit_bom_centavos: totalBom,
      current_selling_price_centavos: Math.trunc(raw.current_selling_price_centavos),
      target_net_margin_pct: targetMargin,
      walkin_srp_centavos: walkinSrp,
      shopee_srp_centavos: shopeeSrp,
      tiktok_srp_centavos: tiktokSrp,
      grabfood_srp_centavos: grabSrp,
      net_profit_at_current_centavos: curCheck.netProfitCentavos,
      max_safe_voucher_centavos: maxSafeVoucher,
      live_floor_price_centavos: floorPrice,
      margin_bleed_alert: isBleed,
      price_spike_alert: isSpike,
      promo_bundle_copy: promoCopy,
      live_host_cue: liveCue,
      needs_review: Boolean(raw.needs_review) || isBleed || isSpike,
      include_in_menu: true,
    });
  }

  return {
    generated_at_manila: refDate,
    primary_channel: primaryChannel,
    tax_regime: params.taxRegime,
    margin_bleed_count: bleedCount,
    price_spike_count: spikeCount,
    total_monthly_leak_estimate_centavos: totalBleedDrag,
    annex_a_sworn_declaration: {
      seller_registered_name: params.businessName,
      business_address: params.businessAddress ?? 'Metro Manila, Philippines',
      tin: params.tin ?? '000-000-000-000',
      taxable_period: `Taxable Year ${refDate.slice(0, 4)}`,
      marketplaces_listed: params.activeMarketplaces ?? ['Shopee Philippines', 'TikTok Shop Philippines', 'GrabFood / GCash'],
      annual_gross_remittances_centavos: params.ytdGrossSalesCentavos,
      exempt_under_500k: params.ytdGrossSalesCentavos <= 50_000_000,
      execution_date: refDate,
      dst_amount_php: 'PHP 30.00',
    },
    items: outItems,
  };
}
