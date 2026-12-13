import { formatPhpAscii } from './centavos';
import { addBankingDaysManila, addDaysToManilaDate, diffDaysManila, toManilaDateString } from '@/lib/time';

export type LegalWorkflowMode = 'SINGIL_COLLECTION' | 'DOLE_HR_SHIELD' | 'KONTRATA_SCAN';
export type LegalRiskSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const SMALL_CLAIMS_MAX_CENTAVOS = 100_000_000; // PHP 1,000,000 (A.M. No. 08-8-7-SC)

export const LEGAL_UPL_SELF_HELP_DISCLAIMER =
  'Palod is a Self-Help Business Template, Deterministic Timeline Calculator & Clause Risk-Flagger — NOT a law firm, collection agency, or electronic notary. Letters and contracts must be signed by you, BP 22 Dishonor Notices served personally or via registered mail with proof of receipt, and Jurats/Affidavits personally notarized before a commissioned Notary Public.';

export interface LegalShieldInputItem {
  id?: string;
  workflow_mode: LegalWorkflowMode;
  counterparty_name: string;
  counterparty_tin_or_id?: string | null;
  counterparty_address?: string | null;
  complainant_city?: string | null;
  respondent_city?: string | null;
  same_city_barangay?: boolean;
  is_corporate_counterparty?: boolean;
  document_ref?: string | null;
  issue_date?: string | null;
  due_or_dishonor_date?: string | null;
  principal_centavos?: number;
  partial_paid_centavos?: number;
  stipulated_interest_bps?: number; // Default 600 bps (6.00% Nacar legal interest)
  annual_escalation_bps?: number; // For KONTRATA lease scanner
  lease_years?: number;
  cusa_monthly_centavos?: number;
  clause_or_charge_summary: string;
  notes?: string | null;
}

export interface LegalShieldComputedItem {
  id: string;
  workflow_mode: LegalWorkflowMode;
  counterparty_name: string;
  counterparty_tin_or_id: string | null;
  counterparty_address: string | null;
  complainant_city: string | null;
  respondent_city: string | null;
  same_city_barangay: boolean;
  is_corporate_counterparty: boolean;
  document_ref: string | null;
  issue_date: string | null;
  due_or_dishonor_date: string | null;
  principal_centavos: number;
  partial_paid_centavos: number;
  stipulated_interest_bps: number;
  accrued_interest_centavos: number;
  total_collectible_centavos: number;
  bp22_five_day_deadline: string | null;
  small_claims_eligible: boolean;
  barangay_kp_required: boolean;
  nte_five_day_deadline: string | null;
  probationary_end_date: string | null;
  risk_severity: LegalRiskSeverity;
  clause_or_charge_summary: string;
  recommended_action_text: string;
  needs_review: boolean;
  include_in_pack: boolean;
}

export interface LegalShieldDeliverables {
  generated_at_manila: string;
  total_principal_centavos: number;
  total_accrued_interest_centavos: number;
  total_collectible_centavos: number;
  small_claims_eligible_count: number;
  barangay_kp_required_count: number;
  bp22_active_count: number;
  dole_high_risk_count: number;
  contract_red_flags_count: number;
  escalation_scripts: Array<{
    counterparty: string;
    stage_1_friendly_viber: string;
    stage_2_firm_soa: string;
    stage_3_final_demand_summary: string;
  }>;
  items: LegalShieldComputedItem[];
}

/**
 * Strips illegal PH labor terms (US-style at-will clauses or Art. 114 illegal cash deposits).
 */
export function sanitizeLaborClauseWarnings(text: string): string[] {
  const warnings: string[] = [];
  if (/\bat[-\s]will\b|\bterminate\s+without\s+cause\s+anytime\b/i.test(text)) {
    warnings.push('Stripped invalid at-will termination phrasing — PH Labor Code mandates Just/Authorized Cause + D.O. 147-15 Twin-Notice.');
  }
  if (/\bcash\s+bond\b|\bsalary\s+deposit\s+for\s+breakage\b/i.test(text)) {
    warnings.push('Flagged Labor Code Art. 114 restriction: unauthorized cash bond deductions require DOLE-permitted conditions.');
  }
  return warnings;
}

export function computeLeaseCompoundExposureCentavos(params: {
  monthlyRentCentavos: number;
  annualEscalationBps: number;
  years: number;
  monthlyCusaCentavos: number;
}): { cumulativeGrossCentavos: number; yearFinalMonthlyCentavos: number } {
  const years = Math.max(1, Math.min(15, Math.trunc(params.years || 3)));
  const esc = Math.max(0, params.annualEscalationBps) / 10000;
  let total = 0;
  let currentMonthly = Math.max(0, Math.trunc(params.monthlyRentCentavos));
  for (let y = 0; y < years; y++) {
    total += (currentMonthly + Math.max(0, Math.trunc(params.monthlyCusaCentavos))) * 12;
    currentMonthly = Math.round(currentMonthly * (1 + esc));
  }
  return {
    cumulativeGrossCentavos: total,
    yearFinalMonthlyCentavos: currentMonthly,
  };
}

export function computeLegalShieldDeliverables(params: {
  referenceDate?: string;
  complainantName: string;
  items: readonly LegalShieldInputItem[];
}): LegalShieldDeliverables {
  const refDate = params.referenceDate ?? toManilaDateString();
  const computed: LegalShieldComputedItem[] = [];
  const scripts: LegalShieldDeliverables['escalation_scripts'] = [];

  for (let idx = 0; idx < params.items.length; idx++) {
    const it = params.items[idx];
    const principal = Math.max(0, Math.trunc(it.principal_centavos ?? 0));
    const partial = Math.max(0, Math.trunc(it.partial_paid_centavos ?? 0));
    const netPrincipal = Math.max(0, principal - partial);
    const rateBps = Math.max(0, Math.trunc(it.stipulated_interest_bps ?? 600));
    const refStart = it.due_or_dishonor_date ?? it.issue_date ?? refDate;
    const daysPast = Math.max(0, diffDaysManila(refStart, refDate));

    if (it.workflow_mode === 'SINGIL_COLLECTION') {
      // Civil Code Art. 1169 + Nacar 6% p.a. day-count interest
      const accruedInterest = Math.round((netPrincipal * (rateBps / 10000) * daysPast) / 365);
      const totalCollectible = netPrincipal + accruedInterest;
      const isCheckDishonor = /BP\s*22|DAIF|CLOSED|BOUNCED|CHECK|PDC/i.test(
        `${it.document_ref ?? ''} ${it.clause_or_charge_summary}`,
      );
      const bp22Deadline = isCheckDishonor
        ? addBankingDaysManila(it.due_or_dishonor_date ?? refDate, 5)
        : null;
      const smallClaims = netPrincipal > 0 && netPrincipal <= SMALL_CLAIMS_MAX_CENTAVOS;
      const sameCity =
        Boolean(it.same_city_barangay) ||
        (Boolean(it.complainant_city) &&
          Boolean(it.respondent_city) &&
          it.complainant_city!.trim().toLowerCase() === it.respondent_city!.trim().toLowerCase());
      const barangayReq = sameCity && !Boolean(it.is_corporate_counterparty);
      const severity: LegalRiskSeverity =
        isCheckDishonor || daysPast >= 90 ? 'CRITICAL' : daysPast >= 45 ? 'HIGH' : 'MEDIUM';

      const actionParts = [
        isCheckDishonor && bp22Deadline
          ? `Serve written BP 22 Notice of Dishonor personally or via Registered Mail (5-banking-day cure deadline: ${bp22Deadline}).`
          : `Serve Formal Extrajudicial Demand Letter (${daysPast}d overdue; ${formatPhpAscii(accruedInterest)} accrued interest @ ${(rateBps / 100).toFixed(2)}% p.a.).`,
        barangayReq ? 'File Barangay KP Form No. 7 prior to court.' : 'Barangay Lupon exempt — eligible directly for First Level Court.',
        smallClaims ? 'Pre-filled Supreme Court Small Claims Form 1-SCC ready (no lawyer required up to PHP 1,000,000).' : 'Exceeds PHP 1M Small Claims cap — consult counsel.',
      ];

      computed.push({
        id: it.id ?? `legal-${idx + 1}`,
        workflow_mode: 'SINGIL_COLLECTION',
        counterparty_name: it.counterparty_name,
        counterparty_tin_or_id: it.counterparty_tin_or_id ?? null,
        counterparty_address: it.counterparty_address ?? null,
        complainant_city: it.complainant_city ?? null,
        respondent_city: it.respondent_city ?? null,
        same_city_barangay: sameCity,
        is_corporate_counterparty: Boolean(it.is_corporate_counterparty),
        document_ref: it.document_ref ?? `INV-${idx + 1}`,
        issue_date: it.issue_date ?? refDate,
        due_or_dishonor_date: refStart,
        principal_centavos: principal,
        partial_paid_centavos: partial,
        stipulated_interest_bps: rateBps,
        accrued_interest_centavos: accruedInterest,
        total_collectible_centavos: totalCollectible,
        bp22_five_day_deadline: bp22Deadline,
        small_claims_eligible: smallClaims,
        barangay_kp_required: barangayReq,
        nte_five_day_deadline: null,
        probationary_end_date: null,
        risk_severity: severity,
        clause_or_charge_summary: it.clause_or_charge_summary,
        recommended_action_text: actionParts.join(' '),
        needs_review: !it.counterparty_address,
        include_in_pack: true,
      });

      scripts.push({
        counterparty: it.counterparty_name,
        stage_1_friendly_viber: `Hi ${it.counterparty_name}, friendly reminder po from ${params.complainantName} re: ${it.document_ref ?? 'Statement'} (${formatPhpAscii(netPrincipal)}). Kindly settle via QR Ph/Bank today so we can keep your account active. Salamat!`,
        stage_2_firm_soa: `STATEMENT REMINDER (${params.complainantName}): Account ${it.document_ref ?? 'DR'} is now ${daysPast} days past due. Total balance including ${(rateBps / 100).toFixed(2)}% interest: ${formatPhpAscii(totalCollectible)}. Please send payment or sign attached Kasunduan sa Pagbabayad.`,
        stage_3_final_demand_summary: bp22Deadline
          ? `CREDITOR FINAL NOTICE (BP 22): Dishonored check ${it.document_ref ?? ''} (${formatPhpAscii(netPrincipal)}). Statutory 5-banking-day settlement deadline expires ${bp22Deadline} from personal receipt.`
          : `CREDITOR FINAL DEMAND: Total collectible ${formatPhpAscii(totalCollectible)} due within 5 days prior to ${barangayReq ? 'Barangay KP Form 7' : 'Small Claims Form 1-SCC'} filing.`,
      });
      continue;
    }

    if (it.workflow_mode === 'DOLE_HR_SHIELD') {
      const nteDate = it.issue_date ?? refDate;
      const nteDeadline = addDaysToManilaDate(nteDate, 5); // DOLE D.O. 147-15 minimum 5 calendar days
      const probEnd = addDaysToManilaDate(it.issue_date ?? refDate, 180); // Labor Code Art. 296 6-month mark
      const sanitized = sanitizeLaborClauseWarnings(it.clause_or_charge_summary);
      const isDismissalTrack = /NTE|AWOL|THEFT|KUPIT|NEGLECT|MISCONDUCT|DISMISS|TERMINAT/i.test(
        `${it.document_ref ?? ''} ${it.clause_or_charge_summary}`,
      );

      computed.push({
        id: it.id ?? `legal-${idx + 1}`,
        workflow_mode: 'DOLE_HR_SHIELD',
        counterparty_name: it.counterparty_name,
        counterparty_tin_or_id: it.counterparty_tin_or_id ?? null,
        counterparty_address: it.counterparty_address ?? null,
        complainant_city: it.complainant_city ?? null,
        respondent_city: it.respondent_city ?? null,
        same_city_barangay: false,
        is_corporate_counterparty: false,
        document_ref: it.document_ref ?? (isDismissalTrack ? 'NTE-147-15' : 'ART-296-PROB'),
        issue_date: nteDate,
        due_or_dishonor_date: null,
        principal_centavos: principal,
        partial_paid_centavos: 0,
        stipulated_interest_bps: 0,
        accrued_interest_centavos: 0,
        total_collectible_centavos: principal,
        bp22_five_day_deadline: null,
        small_claims_eligible: false,
        barangay_kp_required: false,
        nte_five_day_deadline: isDismissalTrack ? nteDeadline : null,
        probationary_end_date: isDismissalTrack ? null : probEnd,
        risk_severity: isDismissalTrack ? 'CRITICAL' : sanitized.length > 0 ? 'HIGH' : 'MEDIUM',
        clause_or_charge_summary: it.clause_or_charge_summary,
        recommended_action_text: isDismissalTrack
          ? `Serve NTE-1 allowing until ${nteDeadline} (5+ calendar days per D.O. 147-15), hold Admin Hearing, and consult PH Labor Counsel BEFORE serving 2nd Notice of Termination.`
          : `Communicate written Art. 296 KPI standards on Day 1; schedule Month-3 & Month-5 reviews before 180-day limit (${probEnd}). ${sanitized.join(' ')}`.trim(),
        needs_review: true,
        include_in_pack: true,
      });
      continue;
    }

    // KONTRATA_SCAN (Commercial Lease / Supplier / MCN Trap Scanner)
    const years = Math.max(1, it.lease_years ?? 3);
    const escBps = it.annual_escalation_bps ?? 700;
    const leaseComp = computeLeaseCompoundExposureCentavos({
      monthlyRentCentavos: principal,
      annualEscalationBps: escBps,
      years,
      monthlyCusaCentavos: it.cusa_monthly_centavos ?? 0,
    });
    const highRiskClause = /PRE-TERM|FORFEIT|EXCLUSIV|LIQUIDATED|WAIV|AUTO-RENEW|ESCALATION/i.test(
      it.clause_or_charge_summary,
    );

    computed.push({
      id: it.id ?? `legal-${idx + 1}`,
      workflow_mode: 'KONTRATA_SCAN',
      counterparty_name: it.counterparty_name,
      counterparty_tin_or_id: it.counterparty_tin_or_id ?? null,
      counterparty_address: it.counterparty_address ?? null,
      complainant_city: it.complainant_city ?? null,
      respondent_city: it.respondent_city ?? null,
      same_city_barangay: false,
      is_corporate_counterparty: true,
      document_ref: it.document_ref ?? 'LEASE-CONTRACT',
      issue_date: it.issue_date ?? refDate,
      due_or_dishonor_date: null,
      principal_centavos: principal,
      partial_paid_centavos: 0,
      stipulated_interest_bps: escBps,
      accrued_interest_centavos: Math.max(0, leaseComp.cumulativeGrossCentavos - principal * 12 * years),
      total_collectible_centavos: leaseComp.cumulativeGrossCentavos,
      bp22_five_day_deadline: null,
      small_claims_eligible: false,
      barangay_kp_required: false,
      nte_five_day_deadline: null,
      probationary_end_date: null,
      risk_severity: highRiskClause ? 'HIGH' : 'MEDIUM',
      clause_or_charge_summary: it.clause_or_charge_summary,
      recommended_action_text: `Compounded ${years}-yr gross exposure: ${formatPhpAscii(leaseComp.cumulativeGrossCentavos)} (Yr-${years} monthly rent ${formatPhpAscii(leaseComp.yearFinalMonthlyCentavos)} + EWT 5% BIR 2307). Attach Counter-Proposal Redline capping escalation <= 5% and refunding security deposit proportionally.`,
      needs_review: highRiskClause,
      include_in_pack: true,
    });
  }

  return {
    generated_at_manila: refDate,
    total_principal_centavos: computed.reduce((s, c) => s + Math.max(0, c.principal_centavos - c.partial_paid_centavos), 0),
    total_accrued_interest_centavos: computed.reduce((s, c) => s + c.accrued_interest_centavos, 0),
    total_collectible_centavos: computed.reduce((s, c) => s + c.total_collectible_centavos, 0),
    small_claims_eligible_count: computed.filter((c) => c.small_claims_eligible).length,
    barangay_kp_required_count: computed.filter((c) => c.barangay_kp_required).length,
    bp22_active_count: computed.filter((c) => Boolean(c.bp22_five_day_deadline)).length,
    dole_high_risk_count: computed.filter((c) => c.workflow_mode === 'DOLE_HR_SHIELD').length,
    contract_red_flags_count: computed.filter((c) => c.workflow_mode === 'KONTRATA_SCAN').length,
    escalation_scripts: scripts,
    items: computed,
  };
}
