import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  getBusinessProfile,
  getClientProfile,
  requireAuthenticatedUser,
} from '@/lib/bouncer/data-adapter';
import { getWorkspaceDetail } from '@/lib/bouncer/workspace-repo';
import { computeBirShieldDeliverables, type BirShieldDeliverables } from '@/lib/engines/bir-shield';
import { buildWorkspaceCsvBuffer, buildWorkspaceXlsxBuffer } from '@/lib/engines/exporters';
import { computeBookkeepingDeliverables } from '@/lib/engines/bookkeeping';
import { renderBookkeepingPdf } from '@/lib/engines/bookkeeping-pdf';
import type { BookkeepingDeliverables } from '@/lib/engines/bookkeeping-types';
import { computeLegalShieldDeliverables, type LegalShieldDeliverables } from '@/lib/engines/legal-shield';
import {
  renderBirShieldFormsPdf,
  renderLegalShieldFormsPdf,
  renderPayrollProFormsPdf,
  renderPresyoBentaFormsPdf,
} from '@/lib/engines/official-forms-pdf';
import { renderTwoUpPayslipsPdf } from '@/lib/engines/payslip-pdf';
import type { PayrollProSummary } from '@/lib/engines/ph-payroll';
import { computePresyoDeliverables, type PresyoDeliverables } from '@/lib/engines/presyo-costing';
import { toManilaDateString } from '@/lib/time';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Law 3: Forever-Free 0-Credit Export — strictly permitted even after 24h promo expires.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser();
    const { id: workspaceId } = await context.params;
    const format = (req.nextUrl.searchParams.get('format') || 'csv').toLowerCase();
    const card = req.nextUrl.searchParams.get('card') || undefined;
    const doc = (req.nextUrl.searchParams.get('doc') || '').toLowerCase();

    const detail = await getWorkspaceDetail(user.id, workspaceId);

    if (format === 'sawt_dat') {
      const profile = await getBusinessProfile(user.id);
      const storedBir = (detail.workspace.metadata as { bir_shield_deliverables?: BirShieldDeliverables })
        ?.bir_shield_deliverables;
      const birDeliverables =
        storedBir ??
        computeBirShieldDeliverables({
          businessName: profile?.business_name ?? 'Tingi MSME Business',
          tin: profile?.tin ?? null,
          taxRegime: profile?.tax_regime ?? 'VAT_12',
          ytdGrossSalesCentavos: profile?.ytd_gross_sales_centavos ?? 0,
          periodEnd: toManilaDateString(),
          items: detail.bir_shield_items ?? [],
          bookkeepingEntries: detail.bookkeeping_entries,
        });
      return new NextResponse(birDeliverables.sawt_dat_content, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="tingi-sawt-${workspaceId.slice(0, 8)}.DAT"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (format === 'csv') {
      const buf = buildWorkspaceCsvBuffer(detail, card);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="tingi-${detail.workspace.agent_code}-${workspaceId.slice(0, 8)}.csv"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (format === 'xlsx') {
      const buf = buildWorkspaceXlsxBuffer(detail);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="tingi-${detail.workspace.agent_code}-${workspaceId.slice(0, 8)}.xlsx"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (format === 'pdf') {
      const profile = await getBusinessProfile(user.id);
      const clientId =
        detail.workspace.client_profile_id ?? detail.bookkeeping_runs[0]?.client_profile_id ?? null;
      const clientProfile = clientId ? await getClientProfile(user.id, clientId) : null;

      if (detail.workspace.agent_code === 'accountant') {
        if (doc === 'bir-forms' || ((detail.bir_shield_items?.length ?? 0) > 0 && detail.bookkeeping_entries.length === 0)) {
          const storedBir = (detail.workspace.metadata as { bir_shield_deliverables?: BirShieldDeliverables })
            ?.bir_shield_deliverables;
          const birDeliverables =
            storedBir ??
            computeBirShieldDeliverables({
              businessName: clientProfile?.business_name ?? profile?.business_name ?? 'Tingi MSME Business',
              tin: clientProfile?.tin ?? profile?.tin ?? null,
              taxRegime: clientProfile?.tax_regime ?? profile?.tax_regime ?? 'VAT_12',
              ytdGrossSalesCentavos: profile?.ytd_gross_sales_centavos ?? 0,
              periodEnd: toManilaDateString(),
              items: detail.bir_shield_items ?? [],
              bookkeepingEntries: detail.bookkeeping_entries,
            });
          const pdfBuf = await renderBirShieldFormsPdf({
            businessName: clientProfile?.business_name ?? profile?.business_name ?? 'Tingi MSME Business',
            tin: clientProfile?.tin ?? profile?.tin ?? null,
            deliverables: birDeliverables,
          });
          return new NextResponse(new Uint8Array(pdfBuf), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Disposition': `attachment; filename="tingi-bir-forms-${workspaceId.slice(0, 8)}.pdf"`,
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }

        const latestRun = detail.bookkeeping_runs[0];
        const metaDeliverables = (
          detail.workspace.metadata as { bookkeeping_deliverables?: BookkeepingDeliverables }
        )?.bookkeeping_deliverables;
        const deliverables =
          latestRun?.deliverables ??
          metaDeliverables ??
          (detail.bookkeeping_entries.length > 0
            ? computeBookkeepingDeliverables({
                entries: detail.bookkeeping_entries,
                bankTransactions: detail.bank_transactions,
                taxRegime: clientProfile?.tax_regime ?? profile?.tax_regime ?? 'VAT_12',
                businessName: clientProfile?.business_name ?? profile?.business_name,
                tin: clientProfile?.tin ?? profile?.tin,
              })
            : null);

        if (!deliverables) {
          throw new TingiApiError(
            'BAD_REQUEST',
            'No finalized bookkeeping run found to export PDF report.',
          );
        }

        const watermarkLocked = Boolean(
          (detail.workspace.metadata as { watermark_locked?: boolean })?.watermark_locked,
        );
        const pdfBuf = await renderBookkeepingPdf({
          businessName:
            clientProfile?.business_name ?? profile?.business_name ?? deliverables.executive_report.business_name,
          tin: clientProfile?.tin ?? profile?.tin ?? deliverables.executive_report.tin,
          deliverables,
          periodLabel: latestRun?.period_label ?? deliverables.executive_report.period_label,
          watermarkLocked,
        });
        return new NextResponse(new Uint8Array(pdfBuf), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="tingi-bookkeeping-${workspaceId.slice(0, 8)}.pdf"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (detail.workspace.agent_code === 'legal') {
        const storedLegal = (detail.workspace.metadata as { legal_shield_deliverables?: LegalShieldDeliverables })
          ?.legal_shield_deliverables;
        const zeroTinMode = Boolean((detail.workspace.metadata as { zero_tin_mode?: boolean })?.zero_tin_mode);
        const legalDeliverables =
          storedLegal ??
          computeLegalShieldDeliverables({
            complainantName: profile?.business_name ?? 'Tingi MSME Owner',
            items: detail.legal_shield_items ?? [],
          });
        const pdfBuf = await renderLegalShieldFormsPdf({
          complainantName: profile?.business_name ?? 'Tingi MSME Owner',
          tin: zeroTinMode ? null : (profile?.tin ?? null),
          deliverables: legalDeliverables,
        });
        return new NextResponse(new Uint8Array(pdfBuf), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="tingi-legal-forms-${workspaceId.slice(0, 8)}.pdf"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (detail.workspace.agent_code === 'socmed') {
        const storedPresyo = (detail.workspace.metadata as { presyo_deliverables?: PresyoDeliverables })
          ?.presyo_deliverables;
        const presyoDeliverables =
          storedPresyo ??
          computePresyoDeliverables({
            businessName: profile?.business_name ?? 'Tingi MSME Seller',
            tin: profile?.tin ?? null,
            taxRegime: profile?.tax_regime ?? 'NON_VAT_8',
            ytdGrossSalesCentavos: profile?.ytd_gross_sales_centavos ?? 0,
            items: detail.presyo_bom_items ?? [],
          });
        const pdfBuf = await renderPresyoBentaFormsPdf({
          deliverables: presyoDeliverables,
        });
        return new NextResponse(new Uint8Array(pdfBuf), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="tingi-annex-a-benta-${workspaceId.slice(0, 8)}.pdf"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const run = detail.payroll_runs[0];
      if (!run || detail.payroll_run_items.length === 0) {
        throw new TingiApiError('BAD_REQUEST', 'No finalized payroll run found to export PDF payslips.');
      }

      if (doc === 'statutory') {
        const storedSummary = (detail.workspace.metadata as { payroll_pro_summary?: PayrollProSummary })
          ?.payroll_pro_summary;
        const pdfBuf = await renderPayrollProFormsPdf({
          businessName: profile?.business_name ?? 'Tingi MSME Employer',
          tin: profile?.tin ?? null,
          run,
          items: detail.payroll_run_items,
          proSummary: storedSummary,
        });
        return new NextResponse(new Uint8Array(pdfBuf), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="tingi-payroll-statutory-${workspaceId.slice(0, 8)}.pdf"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const pdfBuf = await renderTwoUpPayslipsPdf({
        businessName: profile?.business_name ?? 'Tingi MSME Business',
        tin: profile?.tin ?? null,
        run,
        items: detail.payroll_run_items,
      });
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="tingi-payslips-${workspaceId.slice(0, 8)}.pdf"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    throw new TingiApiError('BAD_REQUEST', `Unsupported export format: ${format}`);
  } catch (err) {
    return errorJsonResponse(err);
  }
}
