export type AgentCode = 'accountant' | 'socmed' | 'payroll' | 'legal';
export type PromoCatalogAgentCode = AgentCode | 'all_desks';

export const ALL_PROMO_CODES = [
  'AiAccountant50',
  'AiAccountant79_7d',
  'AiAccountant99_7d',
  'Seller3Store249_14d',
  'Bookkeeper3Client399_30d',
  'AiAccountant499_30d',
  'DesktopBacklogPro1499_30d',
  'NegosyoAllDesks199_7d',
  'AiSocMed50',
  'AiSocMed79_7d',
  'AiSocMed199_30d',
  'AiPayroll50',
  'AiPayroll79_7d',
  'AiPayroll199_14d',
  'AiLegal50',
  'AiLegal79_7d',
  'AiLegal199_30d',
] as const;

export type PromoCode = (typeof ALL_PROMO_CODES)[number];

export interface PromoBundleOption {
  promo_code: PromoCode;
  agent_code: PromoCatalogAgentCode;
  kind: 'sachet' | 'bundle';
  quickPick: boolean;
  label: string;
  shortTitle: string;
  price_php: string;
  price_centavos: number;
  credits: number;
  validity_label: string;
  savingsBadge?: string;
  rollover_note?: string;
  checkoutSubtitle?: string;
}

export const PROMO_UI_CATALOG: readonly PromoBundleOption[] = [
  // Accountant (Resibo) Sachets & Multi-Client / Multi-Store Bundles
  {
    promo_code: 'AiAccountant50',
    agent_code: 'accountant',
    kind: 'sachet',
    quickPick: true,
    label: '24h Sachet · ₱50 (60 cr)',
    shortTitle: '24h Trial',
    price_php: '₱50.00',
    price_centavos: 5000,
    credits: 60,
    validity_label: '24 hrs',
  },
  {
    promo_code: 'AiAccountant79_7d',
    agent_code: 'accountant',
    kind: 'sachet',
    quickPick: true,
    label: '7-Day Rollover · ₱79 (80 cr)',
    shortTitle: '7-Day Rollover',
    price_php: '₱79.00',
    price_centavos: 7900,
    credits: 80,
    validity_label: '7 days',
    savingsBadge: '7d Rollover',
    rollover_note: 'Extends unused active credits',
  },
  {
    promo_code: 'AiAccountant99_7d',
    agent_code: 'accountant',
    kind: 'sachet',
    quickPick: false,
    label: '7-Day Pro · ₱99 (120 cr)',
    shortTitle: '7-Day Pro',
    price_php: '₱99.00',
    price_centavos: 9900,
    credits: 120,
    validity_label: '7 days',
    savingsBadge: '₱0.83 / cr',
    rollover_note: 'Extends unused active credits',
  },
  {
    promo_code: 'Seller3Store249_14d',
    agent_code: 'accountant',
    kind: 'bundle',
    quickPick: true,
    label: '3-Store Seller Bundle · ₱249 (300 cr)',
    shortTitle: '3-Store Bundle',
    price_php: '₱249.00',
    price_centavos: 24900,
    credits: 300,
    validity_label: '14 days',
    savingsBadge: '₱83/store · 3 Stores',
    rollover_note: 'Shopee + TikTok + Lazada 14d rollover',
    checkoutSubtitle: '3-Store Multi-Platform E-Com Pack · 14d Rollover',
  },
  {
    promo_code: 'Bookkeeper3Client399_30d',
    agent_code: 'accountant',
    kind: 'bundle',
    quickPick: true,
    label: '3-Client Desktop Bundle · ₱399 (450 cr)',
    shortTitle: '3-Client Bundle',
    price_php: '₱399.00',
    price_centavos: 39900,
    credits: 450,
    validity_label: '30 days',
    savingsBadge: '₱133/client · 3 TINs',
    rollover_note: 'Shared wallet across 3 Client TIN folders',
    checkoutSubtitle: '3-Client Bookkeeper Desktop Pack · 30d Shared Wallet',
  },
  {
    promo_code: 'AiAccountant499_30d',
    agent_code: 'accountant',
    kind: 'bundle',
    quickPick: false,
    label: 'Practitioner Shared (5 TINs) · ₱499 (600 cr)',
    shortTitle: 'Practitioner 5-TIN',
    price_php: '₱499.00',
    price_centavos: 49900,
    credits: 600,
    validity_label: '30 days',
    savingsBadge: '₱100/client · 5 TINs',
    rollover_note: 'For Multi-TIN client folders',
    checkoutSubtitle: 'Practitioner 5-Client Multi-TIN Pack · 30d Rollover',
  },
  {
    promo_code: 'DesktopBacklogPro1499_30d',
    agent_code: 'accountant',
    kind: 'bundle',
    quickPick: false,
    label: '10-Client Desktop Backlog Pass · ₱1,499 (2,000 cr)',
    shortTitle: '10-Client Pass',
    price_php: '₱1,499.00',
    price_centavos: 149900,
    credits: 2000,
    validity_label: '30 days',
    savingsBadge: '₱0.75/cr · Bulk Pass',
    rollover_note: 'Quarter-end multi-client backlog close',
    checkoutSubtitle: '10-Client Desktop Backlog Pass · 30d Rollover',
  },

  // Cross-Desk All-4-Desks Combo
  {
    promo_code: 'NegosyoAllDesks199_7d',
    agent_code: 'all_desks',
    kind: 'bundle',
    quickPick: false,
    label: 'All-4-Desks Combo · ₱199 (100×4 cr)',
    shortTitle: 'All-4-Desks',
    price_php: '₱199.00',
    price_centavos: 19900,
    credits: 400,
    validity_label: '7 days',
    savingsBadge: '100 cr × All 4 Desks',
    rollover_note: '100 cr Resibo + 100 cr Sweldo + 100 cr Singil + 100 cr Presyo',
    checkoutSubtitle: '100 cr Resibo + 100 cr Sweldo + 100 cr Singil + 100 cr Presyo · 7d',
  },

  // Presyo & Benta (socmed)
  {
    promo_code: 'AiSocMed50',
    agent_code: 'socmed',
    kind: 'sachet',
    quickPick: true,
    label: '24h Sachet · ₱50 (60 cr)',
    shortTitle: '24h Trial',
    price_php: '₱50.00',
    price_centavos: 5000,
    credits: 60,
    validity_label: '24 hrs',
  },
  {
    promo_code: 'AiSocMed79_7d',
    agent_code: 'socmed',
    kind: 'sachet',
    quickPick: true,
    label: '7-Day Rollover · ₱79 (80 cr)',
    shortTitle: '7-Day Rollover',
    price_php: '₱79.00',
    price_centavos: 7900,
    credits: 80,
    validity_label: '7 days',
    savingsBadge: '7d Rollover',
    rollover_note: 'Extends unused active credits',
  },
  {
    promo_code: 'AiSocMed199_30d',
    agent_code: 'socmed',
    kind: 'bundle',
    quickPick: true,
    label: '30-Day Margin & Promo · ₱199 (250 cr)',
    shortTitle: '30-Day Margin',
    price_php: '₱199.00',
    price_centavos: 19900,
    credits: 250,
    validity_label: '30 days',
    savingsBadge: 'Full Month SKU Guard',
    rollover_note: 'Covers BOM yields, Shopee/TikTok/Grab SRPs & Annex A',
    checkoutSubtitle: 'Presyo & Benta 30-Day Margin Bundle · 30d Rollover',
  },

  // Sweldo & DOLE HR Pro (payroll)
  {
    promo_code: 'AiPayroll50',
    agent_code: 'payroll',
    kind: 'sachet',
    quickPick: true,
    label: '24h Sachet · ₱50 (60 cr)',
    shortTitle: '24h Trial',
    price_php: '₱50.00',
    price_centavos: 5000,
    credits: 60,
    validity_label: '24 hrs',
  },
  {
    promo_code: 'AiPayroll79_7d',
    agent_code: 'payroll',
    kind: 'sachet',
    quickPick: true,
    label: '7-Day Rollover · ₱79 (80 cr)',
    shortTitle: '7-Day Rollover',
    price_php: '₱79.00',
    price_centavos: 7900,
    credits: 80,
    validity_label: '7 days',
    savingsBadge: '7d Rollover',
    rollover_note: 'Extends unused active credits',
  },
  {
    promo_code: 'AiPayroll199_14d',
    agent_code: 'payroll',
    kind: 'bundle',
    quickPick: true,
    label: 'DOLE HR Cutoff Bundle · ₱199 (250 cr)',
    shortTitle: 'DOLE HR Pack',
    price_php: '₱199.00',
    price_centavos: 19900,
    credits: 250,
    validity_label: '14 days',
    savingsBadge: 'Covers 2 Cutoffs',
    rollover_note: 'Covers multi-rate DTR, SSS/PH, 13th-Mo & 2316 forms',
    checkoutSubtitle: 'Sweldo & DOLE HR Pro Cutoff Bundle · 14d Rollover',
  },

  // Singil & Kontrata Legal Shield (legal)
  {
    promo_code: 'AiLegal50',
    agent_code: 'legal',
    kind: 'sachet',
    quickPick: true,
    label: '24h Sachet · ₱50 (60 cr)',
    shortTitle: '24h Trial',
    price_php: '₱50.00',
    price_centavos: 5000,
    credits: 60,
    validity_label: '24 hrs',
  },
  {
    promo_code: 'AiLegal79_7d',
    agent_code: 'legal',
    kind: 'sachet',
    quickPick: true,
    label: '7-Day Rollover · ₱79 (80 cr)',
    shortTitle: '7-Day Rollover',
    price_php: '₱79.00',
    price_centavos: 7900,
    credits: 80,
    validity_label: '7 days',
    savingsBadge: '7d Rollover',
    rollover_note: 'Extends unused active credits',
  },
  {
    promo_code: 'AiLegal199_30d',
    agent_code: 'legal',
    kind: 'bundle',
    quickPick: true,
    label: '30-Day Legal & Singil · ₱199 (250 cr)',
    shortTitle: '30-Day Legal',
    price_php: '₱199.00',
    price_centavos: 19900,
    credits: 250,
    validity_label: '30 days',
    savingsBadge: 'BP 22 + DOLE NTE',
    rollover_note: 'Covers DR Aging, Form 1-SCC, NTEs & Lease Scans',
    checkoutSubtitle: 'Singil & Kontrata 30-Day Shield · 30d Rollover',
  },
];

export const PROMO_UI_MAP: Record<PromoCode, PromoBundleOption> = Object.fromEntries(
  PROMO_UI_CATALOG.map((item) => [item.promo_code, item]),
) as Record<PromoCode, PromoBundleOption>;

export const FEATURED_BUNDLES: readonly PromoBundleOption[] = [
  PROMO_UI_MAP.Bookkeeper3Client399_30d,
  PROMO_UI_MAP.Seller3Store249_14d,
  PROMO_UI_MAP.NegosyoAllDesks199_7d,
  PROMO_UI_MAP.AiAccountant499_30d,
];

export function getAgentModalOptions(agent: AgentCode): PromoBundleOption[] {
  const nativeOptions = PROMO_UI_CATALOG.filter((o) => o.agent_code === agent);
  const combo = PROMO_UI_MAP.NegosyoAllDesks199_7d;
  return [...nativeOptions, combo];
}

export function getAgentQuickPicks(agent: AgentCode): PromoBundleOption[] {
  const options = getAgentModalOptions(agent);
  const quick = options.filter((o) => o.quickPick);
  if (quick.length < 4) {
    quick.push(PROMO_UI_MAP.NegosyoAllDesks199_7d);
  }
  return quick.slice(0, 4);
}
