'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { Download, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  CHART_OF_ACCOUNTS,
  DOCUMENT_CATEGORY_MAP,
  type BookkeepingEntryRecord,
  type PaymentChannel,
} from '@/lib/engines/bookkeeping-types';
import { centavosToPesosNumber, formatPhp, pesosToCentavos } from '@/lib/engines/centavos';
import { formatManilaShortDate } from '@/lib/time';

const BIR_CATEGORY_LABELS: Record<string, string> = {
  COST_OF_GOODS: 'Cost of Goods',
  SUPPLIES: 'Store Supplies',
  UTILITIES: 'Utilities',
  RENT: 'Rent & Space',
  SALARIES_WAGES: 'Staff Wages',
  TRANSPORT_FUEL: 'Fuel & Delivery',
  MEALS_REPRESENTATION: 'Meals & Rep.',
  MARKETING_ADS: 'Marketing & Ads',
  REPAIRS_MAINTENANCE: 'Repairs & Maint.',
  TAXES_LICENSES: 'Taxes & Permits',
  OTHER_OPEX: 'Other Expenses',
};

const PLATFORM_LABELS: Record<string, string> = {
  FACEBOOK: 'Facebook',
  INSTAGRAM: 'Instagram',
  TIKTOK: 'TikTok',
};

function formatBirCategory(code: string): string {
  return (
    BIR_CATEGORY_LABELS[code] ??
    code
      .toLowerCase()
      .split('_')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ')
  );
}

function formatDtrReason(reason: string | null): string {
  if (!reason) return 'Check punch';
  if (!reason.includes('_')) return reason;
  return reason
    .toLowerCase()
    .split('_')
    .map((w, idx) => (idx === 0 && w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/**
 * Renders either mobile Cattleya Ledger Slips (<768px) or desktop Table (>=768px)
 * so only one input set exists in the DOM at a time.
 */
function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return isDesktop;
}

export interface ReceiptRowView {
  id: string;
  merchant_name: string;
  tin: string | null;
  or_si_number: string | null;
  transaction_date: string;
  bir_category: string;
  vat_classification: string;
  gross_centavos: number;
  vatable_sales_centavos: number;
  vat_amount_centavos: number;
  needs_review: boolean;
  math_mismatch: boolean;
  duplicate_suspect: boolean;
  include_in_pnl: boolean;
}

export interface DtrRowView {
  id: string;
  employee_name_raw: string;
  work_date: string;
  time_in: string | null;
  time_out: string | null;
  break_minutes: number;
  day_type: string;
  worked_minutes: number;
  night_diff_minutes: number;
  overtime_minutes: number;
  needs_review: boolean;
  review_reason: string | null;
}

export interface SocmedRowView {
  id: string;
  card_type: string;
  day_index: number;
  scheduled_date: string | null;
  platform: string;
  content_angle: string;
  headline_or_hook: string;
  taglish_caption: string;
  cta_text: string;
}

export function ZeroCreditExportBar({
  workspaceId,
  agentCode,
  hasPayrollPdf,
  hasPresyoPdf,
}: {
  workspaceId: string;
  agentCode: 'accountant' | 'socmed' | 'payroll' | 'legal';
  hasPayrollPdf?: boolean;
  hasPresyoPdf?: boolean;
}) {
  const showPdfBtn =
    agentCode === 'accountant' ||
    agentCode === 'legal' ||
    (agentCode === 'payroll' && hasPayrollPdf) ||
    (agentCode === 'socmed' && hasPresyoPdf);

  const pdfLabel =
    agentCode === 'accountant'
      ? 'Report (.PDF)'
      : agentCode === 'legal'
        ? 'Forms (.PDF)'
        : agentCode === 'socmed'
          ? 'Annex "A" (.PDF)'
          : 'Payslips (.PDF)';

  return (
    <div className="sticky bottom-0 z-30 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#1D3557] bg-white px-3 py-2.5">
      <span className="hidden sm:inline text-xs font-semibold text-[#1D3557]">Free export</span>
      <div className="flex w-full sm:w-auto flex-wrap gap-2">
        <Button asChild variant="outline" size="sm" className="flex-1 sm:flex-none" data-testid="export-csv-btn">
          <a href={`/api/workspaces/${workspaceId}/export?format=csv`}>
            <Download className="h-4 w-4" /> .CSV
          </a>
        </Button>
        {agentCode !== 'payroll' || !hasPayrollPdf ? (
          <Button asChild size="sm" className="flex-1 sm:flex-none" data-testid="export-xlsx-btn">
            <a href={`/api/workspaces/${workspaceId}/export?format=xlsx`}>
              <Download className="h-4 w-4" /> .XLSX
            </a>
          </Button>
        ) : null}
        {showPdfBtn ? (
          <Button
            asChild
            variant={agentCode === 'accountant' ? 'secondary' : 'default'}
            size="sm"
            className="flex-1 sm:flex-none"
            data-testid="export-pdf-btn"
          >
            <a href={`/api/workspaces/${workspaceId}/export?format=pdf`}>
              <Download className="h-4 w-4" /> {pdfLabel}
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function useDebouncedRowPatch(
  workspaceId: string,
  onSuccess: (resJson?: Record<string, unknown>) => void | Promise<void>,
) {
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
    };
  }, []);

  function patchRow(
    table:
      | 'bookkeeping_entries'
      | 'receipt_rows'
      | 'bank_transactions'
      | 'socmed_outputs'
      | 'dtr_rows'
      | 'bir_shield_items'
      | 'legal_shield_items'
      | 'presyo_bom_items',
    rowId: string,
    patch: Record<string, unknown>,
    immediate = false,
  ) {
    try {
      localStorage.setItem(`tingi_draft_${workspaceId}_${rowId}`, JSON.stringify(patch));
    } catch {
      // ignore quota errors
    }

    const existing = timers.current.get(rowId);
    if (existing) clearTimeout(existing);
    setSaveState('saving');

    const executePatch = async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/rows`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table, row_id: rowId, patch }),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        try {
          localStorage.removeItem(`tingi_draft_${workspaceId}_${rowId}`);
        } catch {
          // ignore
        }
        await onSuccess(json);
        setSaveState('saved');
      } else {
        setSaveState('idle');
      }
    };

    if (immediate) {
      void executePatch();
      return;
    }

    const handle = setTimeout(() => {
      void executePatch();
    }, 350);

    timers.current.set(rowId, handle);
  }

  return { saveState, patchRow };
}

export function SaveStatusBadge({ state }: { state: 'idle' | 'saving' | 'saved' }) {
  if (state === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52627A]">
        <Loader2 className="h-3 w-3 animate-spin" /> Saving...
      </span>
    );
  }
  if (state === 'saved') {
    return <span className="text-xs font-semibold text-[#1D3557]">✓ Saved (0 Credits)</span>;
  }
  return null;
}

function TanStackStickyTable<T>({
  data,
  columns,
  firstColWidth = 'min-w-[180px]',
}: {
  data: T[];
  columns: ColumnDef<T>[];
  firstColWidth?: string;
}) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((hg) => (
          <TableRow key={hg.id}>
            {hg.headers.map((header, idx) => (
              <TableHead
                key={header.id}
                className={idx === 0 ? `sticky left-0 z-10 border-r border-[#D5DFEC] bg-[#EBF0F7] ${firstColWidth}` : undefined}
              >
                {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getVisibleCells().map((cell, idx) => (
              <TableCell
                key={cell.id}
                className={idx === 0 ? `sticky left-0 z-10 border-r border-[#E3EAF3] bg-white font-medium ${firstColWidth}` : undefined}
              >
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ReceiptLedgerMark({ r }: { r: ReceiptRowView }) {
  const hasFlags = r.math_mismatch || r.duplicate_suspect || r.needs_review;
  if (!hasFlags) {
    return <span className="whitespace-nowrap text-xs font-medium text-[#52627A]">✓ Tallied</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {r.math_mismatch && <Badge variant="destructive">VAT math off</Badge>}
      {r.duplicate_suspect && <Badge variant="warning">Possible duplicate</Badge>}
      {r.needs_review && !r.math_mismatch && <Badge variant="warning">Check entry</Badge>}
    </div>
  );
}

export function ReceiptsEditableTable({
  workspaceId,
  rows,
  onReload,
}: {
  workspaceId: string;
  rows: ReceiptRowView[];
  onReload: () => void;
}) {
  const isDesktop = useIsDesktop();
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId, onReload);
  const totalIncluded = rows.filter((r) => r.include_in_pnl).reduce((s, r) => s + r.gross_centavos, 0);

  function patchGross(rowId: string, rawValue: string) {
    const val = Number(rawValue);
    if (Number.isFinite(val) && val >= 0) {
      const gross = pesosToCentavos(val);
      const vatable = Math.round((gross * 100) / 112);
      patchRow('receipt_rows', rowId, {
        gross_centavos: gross,
        vatable_sales_centavos: vatable,
        vat_amount_centavos: gross - vatable,
      });
    }
  }

  const columns = useMemo<ColumnDef<ReceiptRowView>[]>(
    () => [
      {
        accessorKey: 'merchant_name',
        header: 'Merchant',
        cell: ({ row }) => (
          <Input
            defaultValue={row.original.merchant_name}
            className="min-w-[200px]"
            data-testid={`receipt-merchant-${row.original.id}`}
            onChange={(e) => patchRow('receipt_rows', row.original.id, { merchant_name: e.target.value })}
          />
        ),
      },
      {
        id: 'flags',
        header: 'Ledger Mark',
        cell: ({ row }) => <ReceiptLedgerMark r={row.original} />,
      },
      {
        accessorKey: 'transaction_date',
        header: 'Date',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs text-[#0F1D30]">
            {formatManilaShortDate(row.original.transaction_date)}
          </span>
        ),
      },
      {
        accessorKey: 'bir_category',
        header: 'BIR Category',
        cell: ({ row }) => (
          <span className="text-xs text-[#52627A] whitespace-nowrap">
            {formatBirCategory(row.original.bir_category)}
          </span>
        ),
      },
      {
        accessorKey: 'gross_centavos',
        header: 'Gross (₱)',
        cell: ({ row }) => (
          <Input
            type="number"
            step="0.01"
            className="tabular-nums min-w-[115px]"
            defaultValue={centavosToPesosNumber(row.original.gross_centavos).toFixed(2)}
            onChange={(e) => patchGross(row.original.id, e.target.value)}
          />
        ),
      },
      {
        accessorKey: 'include_in_pnl',
        header: 'Include P&L',
        cell: ({ row }) => (
          <Switch
            checked={row.original.include_in_pnl}
            onCheckedChange={(checked) => patchRow('receipt_rows', row.original.id, { include_in_pnl: checked })}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId],
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#52627A]">
          {rows.length} receipts ·{' '}
          <span className="font-display tabular-nums font-bold text-[#0F1D30] ledger-double-rule">
            {formatPhp(totalIncluded)}
          </span>
        </p>
        <SaveStatusBadge state={saveState} />
      </div>

      {isDesktop ? (
        <TanStackStickyTable data={rows} columns={columns} firstColWidth="min-w-[220px]" />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r, idx) => (
            <div key={r.id} className="cattleya-sheet rounded-[5px] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAF3] pb-2">
                <span className="tabular-nums text-xs font-medium text-[#52627A]">
                  #{idx + 1} · {formatManilaShortDate(r.transaction_date)} · {formatBirCategory(r.bir_category)}
                </span>
                <ReceiptLedgerMark r={r} />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`merchant-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  Merchant
                </Label>
                <Input
                  id={`merchant-${r.id}`}
                  defaultValue={r.merchant_name}
                  data-testid={`receipt-merchant-${r.id}`}
                  onChange={(e) => patchRow('receipt_rows', r.id, { merchant_name: e.target.value })}
                />
              </div>

              <div className="flex items-end justify-between gap-3">
                <div className="flex-1 min-w-0 space-y-1">
                  <Label htmlFor={`gross-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                    Gross (₱)
                  </Label>
                  <Input
                    id={`gross-${r.id}`}
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    defaultValue={centavosToPesosNumber(r.gross_centavos).toFixed(2)}
                    onChange={(e) => patchGross(r.id, e.target.value)}
                  />
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0 pb-1">
                  <span className="text-[11px] font-medium text-[#52627A]">Include P&L</span>
                  <Switch
                    checked={r.include_in_pnl}
                    onCheckedChange={(checked) => patchRow('receipt_rows', r.id, { include_in_pnl: checked })}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DtrEditableTable({
  workspaceId,
  rows,
  onReload,
}: {
  workspaceId: string;
  rows: DtrRowView[];
  onReload: () => void;
}) {
  const isDesktop = useIsDesktop();
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId, onReload);

  const columns = useMemo<ColumnDef<DtrRowView>[]>(
    () => [
      {
        accessorKey: 'employee_name_raw',
        header: 'Employee',
        cell: ({ row }) => <span>{row.original.employee_name_raw}</span>,
      },
      {
        id: 'status',
        header: 'Ledger Mark',
        cell: ({ row }) =>
          row.original.needs_review ? (
            <Badge variant="destructive">{formatDtrReason(row.original.review_reason)}</Badge>
          ) : (
            <span className="whitespace-nowrap text-xs font-medium text-[#52627A]">✓ Complete</span>
          ),
      },
      {
        accessorKey: 'work_date',
        header: 'Date',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs text-[#0F1D30]">
            {formatManilaShortDate(row.original.work_date)}
          </span>
        ),
      },
      {
        accessorKey: 'time_in',
        header: 'Time In',
        cell: ({ row }) => (
          <Input
            defaultValue={row.original.time_in ?? ''}
            placeholder="08:00"
            className="tabular-nums min-w-[96px]"
            onChange={(e) => {
              if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                patchRow('dtr_rows', row.original.id, { time_in: e.target.value });
              }
            }}
          />
        ),
      },
      {
        accessorKey: 'time_out',
        header: 'Time Out',
        cell: ({ row }) => (
          <Input
            defaultValue={row.original.time_out ?? ''}
            placeholder="17:00"
            data-testid={`dtr-timeout-${row.original.id}`}
            className={`tabular-nums min-w-[96px] ${
              row.original.needs_review && !row.original.time_out
                ? 'border-[#A61E2A] bg-[#FFF8F8] font-semibold'
                : ''
            }`}
            onChange={(e) => {
              if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                patchRow('dtr_rows', row.original.id, { time_out: e.target.value });
              }
            }}
          />
        ),
      },
      {
        accessorKey: 'worked_minutes',
        header: 'Hours',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs text-[#0F1D30]">
            {(row.original.worked_minutes / 60).toFixed(1)}h
            {row.original.night_diff_minutes > 0 ? ` (${(row.original.night_diff_minutes / 60).toFixed(1)}h ND)` : ''}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId],
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#52627A]">{rows.length} entries</p>
        <SaveStatusBadge state={saveState} />
      </div>

      {isDesktop ? (
        <TanStackStickyTable data={rows} columns={columns} firstColWidth="min-w-[170px]" />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <div key={r.id} className="cattleya-sheet rounded-[5px] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAF3] pb-2">
                <span className="font-display text-sm font-bold text-[#0F1D30]">{r.employee_name_raw}</span>
                {r.needs_review ? (
                  <Badge variant="destructive">{formatDtrReason(r.review_reason)}</Badge>
                ) : (
                  <span className="whitespace-nowrap text-xs font-medium text-[#52627A]">✓ Complete</span>
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-[#52627A] tabular-nums">
                <span>{formatManilaShortDate(r.work_date)}</span>
                <span className="font-medium text-[#0F1D30]">
                  {(r.worked_minutes / 60).toFixed(1)}h
                  {r.night_diff_minutes > 0 ? ` (${(r.night_diff_minutes / 60).toFixed(1)}h ND)` : ''}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor={`timein-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                    Time In
                  </Label>
                  <Input
                    id={`timein-${r.id}`}
                    defaultValue={r.time_in ?? ''}
                    placeholder="08:00"
                    className="tabular-nums"
                    onChange={(e) => {
                      if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                        patchRow('dtr_rows', r.id, { time_in: e.target.value });
                      }
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`timeout-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                    Time Out
                  </Label>
                  <Input
                    id={`timeout-${r.id}`}
                    defaultValue={r.time_out ?? ''}
                    placeholder="17:00"
                    data-testid={`dtr-timeout-${r.id}`}
                    className={`tabular-nums ${
                      r.needs_review && !r.time_out ? 'border-[#A61E2A] bg-[#FFF8F8] font-semibold' : ''
                    }`}
                    onChange={(e) => {
                      if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                        patchRow('dtr_rows', r.id, { time_out: e.target.value });
                      }
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SocmedEditableTable({
  workspaceId,
  rows,
  onReload,
}: {
  workspaceId: string;
  rows: SocmedRowView[];
  onReload: () => void;
}) {
  const isDesktop = useIsDesktop();
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId, onReload);

  const columns = useMemo<ColumnDef<SocmedRowView>[]>(
    () => [
      {
        accessorKey: 'day_index',
        header: 'Day',
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold whitespace-nowrap text-xs text-[#0F1D30]">
            Day {String(row.original.day_index).padStart(2, '0')}
            {row.original.scheduled_date ? ` · ${formatManilaShortDate(row.original.scheduled_date)}` : ''}
          </span>
        ),
      },
      {
        accessorKey: 'platform',
        header: 'Channel',
        cell: ({ row }) => (
          <span className="text-xs font-semibold text-[#1D3557]">
            {PLATFORM_LABELS[row.original.platform] ?? row.original.platform}
          </span>
        ),
      },
      {
        accessorKey: 'headline_or_hook',
        header: 'Hook / Headline',
        cell: ({ row }) => (
          <Input
            className="min-w-[230px]"
            defaultValue={row.original.headline_or_hook}
            onChange={(e) => patchRow('socmed_outputs', row.original.id, { headline_or_hook: e.target.value })}
          />
        ),
      },
      {
        accessorKey: 'taglish_caption',
        header: 'Taglish Caption',
        cell: ({ row }) => (
          <Textarea
            rows={2}
            className="min-h-[60px] min-w-[300px] py-1.5 text-xs leading-relaxed"
            defaultValue={row.original.taglish_caption}
            onChange={(e) => patchRow('socmed_outputs', row.original.id, { taglish_caption: e.target.value })}
          />
        ),
      },
      {
        accessorKey: 'cta_text',
        header: 'CTA',
        cell: ({ row }) => (
          <Input
            className="min-w-[190px]"
            defaultValue={row.original.cta_text}
            onChange={(e) => patchRow('socmed_outputs', row.original.id, { cta_text: e.target.value })}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId],
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#52627A]">{rows.length} posts</p>
        <SaveStatusBadge state={saveState} />
      </div>

      {isDesktop ? (
        <TanStackStickyTable data={rows} columns={columns} firstColWidth="min-w-[130px]" />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <div key={r.id} className="cattleya-sheet rounded-[5px] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAF3] pb-2">
                <span className="tabular-nums font-display text-sm font-bold text-[#0F1D30]">
                  Day {String(r.day_index).padStart(2, '0')}
                  {r.scheduled_date ? ` · ${formatManilaShortDate(r.scheduled_date)}` : ''}
                </span>
                <span className="text-xs font-semibold text-[#1D3557]">
                  {PLATFORM_LABELS[r.platform] ?? r.platform}
                </span>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`hook-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  Hook / Headline
                </Label>
                <Input
                  id={`hook-${r.id}`}
                  defaultValue={r.headline_or_hook}
                  onChange={(e) => patchRow('socmed_outputs', r.id, { headline_or_hook: e.target.value })}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`cap-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  Taglish Caption
                </Label>
                <Textarea
                  id={`cap-${r.id}`}
                  rows={3}
                  className="min-h-[76px] text-xs leading-relaxed"
                  defaultValue={r.taglish_caption}
                  onChange={(e) => patchRow('socmed_outputs', r.id, { taglish_caption: e.target.value })}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`cta-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  CTA
                </Label>
                <Input
                  id={`cta-${r.id}`}
                  defaultValue={r.cta_text}
                  onChange={(e) => patchRow('socmed_outputs', r.id, { cta_text: e.target.value })}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BankTransactionView {
  id: string;
  transaction_date: string;
  description: string;
  debit_centavos: number;
  credit_centavos: number;
  match_status: string;
}

function BankMatchBadge({ status }: { status: string }) {
  if (status === 'MATCHED_RECEIPT') {
    return <span className="whitespace-nowrap text-xs font-medium text-[#52627A]">✓ Matched</span>;
  }
  if (status === 'UNMATCHED_DEPOSIT') {
    return <Badge variant="default">Deposit</Badge>;
  }
  return <Badge variant="warning">Unmatched</Badge>;
}

export function BankTransactionsEditableTable({
  workspaceId,
  rows,
  onReload,
}: {
  workspaceId: string;
  rows: BankTransactionView[];
  onReload: () => void;
}) {
  const isDesktop = useIsDesktop();
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId, onReload);

  const columns = useMemo<ColumnDef<BankTransactionView>[]>(
    () => [
      {
        accessorKey: 'description',
        header: 'Bank / GCash Entry',
        cell: ({ row }) => (
          <Input
            className="min-w-[230px]"
            defaultValue={row.original.description}
            data-testid={`bank-desc-${row.original.id}`}
            onChange={(e) => patchRow('bank_transactions', row.original.id, { description: e.target.value })}
          />
        ),
      },
      {
        accessorKey: 'match_status',
        header: 'Match Status',
        cell: ({ row }) => (
          <Select
            defaultValue={row.original.match_status}
            onValueChange={(v) => patchRow('bank_transactions', row.original.id, { match_status: v })}
          >
            <SelectTrigger className="min-w-[150px] h-9 min-h-[36px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="MATCHED_RECEIPT">Matched</SelectItem>
              <SelectItem value="UNMATCHED_EXPENSE">Unmatched</SelectItem>
              <SelectItem value="UNMATCHED_DEPOSIT">Deposit</SelectItem>
            </SelectContent>
          </Select>
        ),
      },
      {
        accessorKey: 'transaction_date',
        header: 'Date',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs text-[#0F1D30]">
            {formatManilaShortDate(row.original.transaction_date)}
          </span>
        ),
      },
      {
        accessorKey: 'debit_centavos',
        header: 'Debit',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs font-semibold text-[#0F1D30]">
            {row.original.debit_centavos > 0 ? formatPhp(row.original.debit_centavos) : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'credit_centavos',
        header: 'Credit',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs font-semibold text-[#1D3557]">
            {row.original.credit_centavos > 0 ? formatPhp(row.original.credit_centavos) : '—'}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId],
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#52627A]">{rows.length} bank lines</p>
        <SaveStatusBadge state={saveState} />
      </div>

      {isDesktop ? (
        <TanStackStickyTable data={rows} columns={columns} firstColWidth="min-w-[250px]" />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <div key={r.id} className="cattleya-sheet rounded-[5px] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAF3] pb-2">
                <span className="tabular-nums text-xs font-medium text-[#52627A]">
                  {formatManilaShortDate(r.transaction_date)}
                </span>
                <BankMatchBadge status={r.match_status} />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`bank-desc-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  Description
                </Label>
                <Input
                  id={`bank-desc-${r.id}`}
                  defaultValue={r.description}
                  data-testid={`bank-desc-${r.id}`}
                  onChange={(e) => patchRow('bank_transactions', r.id, { description: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-end">
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium text-[#52627A]">Match Status</Label>
                  <Select
                    defaultValue={r.match_status}
                    onValueChange={(v) => patchRow('bank_transactions', r.id, { match_status: v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="MATCHED_RECEIPT">Matched</SelectItem>
                      <SelectItem value="UNMATCHED_EXPENSE">Unmatched</SelectItem>
                      <SelectItem value="UNMATCHED_DEPOSIT">Deposit</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="text-right pb-2">
                  <p className="text-[11px] text-[#52627A]">{r.debit_centavos > 0 ? 'Debit' : 'Credit'}</p>
                  <p className="font-display text-sm font-bold tabular-nums text-[#0F1D30]">
                    {formatPhp(r.debit_centavos > 0 ? r.debit_centavos : r.credit_centavos)}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  CASH: 'Cash',
  BANK: 'Bank',
  EWALLET: 'E-Wallet',
  AR: 'Receivable',
  AP: 'Payable',
  NON_CASH: 'Non-Cash',
};

const PROVENANCE_LABELS: Record<string, string> = {
  OCR_VERIFIED: 'OCR Verified',
  CSV_IMPORTED: 'CSV Imported',
  USER_EDITED: 'Edited',
  INFORMAL_PALENGKE_CASH: 'Palengke Cash',
};

function formatProvenance(r: BookkeepingEntryRecord): string {
  if (r.is_informal_cash || r.provenance === 'INFORMAL_PALENGKE_CASH') {
    return PROVENANCE_LABELS.INFORMAL_PALENGKE_CASH;
  }
  if (r.is_user_edited || r.provenance === 'USER_EDITED') {
    return PROVENANCE_LABELS.USER_EDITED;
  }
  return PROVENANCE_LABELS[r.provenance ?? 'OCR_VERIFIED'] ?? 'OCR Verified';
}

function BookkeepingLedgerMark({ r }: { r: BookkeepingEntryRecord }) {
  const hasFlags = r.math_mismatch || r.duplicate_suspect || r.needs_review;
  if (!hasFlags) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary">{formatProvenance(r)}</Badge>
        <span className="whitespace-nowrap text-xs font-medium text-[#52627A]">✓ Tallied</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Badge variant="secondary">{formatProvenance(r)}</Badge>
      {r.math_mismatch && <Badge variant="destructive">VAT math off</Badge>}
      {r.duplicate_suspect && <Badge variant="warning">Possible duplicate</Badge>}
      {r.needs_review && !r.math_mismatch && <Badge variant="warning">Check entry</Badge>}
    </div>
  );
}

export function BookkeepingEntriesEditableTable({
  workspaceId,
  rows,
  watermarkLocked = false,
  onPatched,
}: {
  workspaceId: string;
  rows: BookkeepingEntryRecord[];
  watermarkLocked?: boolean;
  onPatched: (resJson?: Record<string, unknown>) => void | Promise<void>;
}) {
  const isDesktop = useIsDesktop();
  const { saveState, patchRow } = useDebouncedRowPatch(workspaceId, onPatched);
  const totalIncluded = rows
    .filter((r) => r.include_in_books)
    .reduce((sum, r) => sum + r.gross_centavos, 0);

  function patchCounterparty(rowId: string, rawValue: string) {
    if (rawValue.trim().length > 0) {
      patchRow('bookkeeping_entries', rowId, { merchant_or_counterparty: rawValue });
    }
  }

  function patchGross(rowId: string, rawValue: string) {
    if (rawValue.trim() === '') return;
    const val = Number(rawValue);
    if (Number.isFinite(val) && val >= 0) {
      patchRow('bookkeeping_entries', rowId, { gross_centavos: pesosToCentavos(val) });
    }
  }

  const columns = useMemo<ColumnDef<BookkeepingEntryRecord>[]>(
    () => [
      {
        accessorKey: 'merchant_or_counterparty',
        header: 'Counterparty',
        cell: ({ row }) => (
          <Input
            defaultValue={row.original.merchant_or_counterparty}
            className="min-w-[200px]"
            disabled={watermarkLocked}
            data-testid={`entry-merchant-${row.original.id}`}
            onChange={(e) => patchCounterparty(row.original.id, e.target.value)}
          />
        ),
      },
      {
        id: 'flags',
        header: 'Ledger Mark',
        cell: ({ row }) => <BookkeepingLedgerMark r={row.original} />,
      },
      {
        accessorKey: 'transaction_date',
        header: 'Date',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap text-xs text-[#0F1D30]">
            {formatManilaShortDate(row.original.transaction_date)}
          </span>
        ),
      },
      {
        accessorKey: 'document_category',
        header: 'Category',
        cell: ({ row }) => (
          <span className="text-xs text-[#52627A] whitespace-nowrap">
            {DOCUMENT_CATEGORY_MAP[row.original.document_category]?.label ?? 'Document'}
          </span>
        ),
      },
      {
        accessorKey: 'coa_code',
        header: 'Account',
        cell: ({ row }) => (
          <span className="text-xs text-[#0F1D30] whitespace-nowrap">
            {row.original.coa_code} · {CHART_OF_ACCOUNTS[row.original.coa_code]?.name ?? 'Account'}
          </span>
        ),
      },
      {
        accessorKey: 'gross_centavos',
        header: 'Gross (₱)',
        cell: ({ row }) => (
          <Input
            type="number"
            step="0.01"
            className="tabular-nums min-w-[115px]"
            disabled={watermarkLocked}
            data-testid={`entry-gross-${row.original.id}`}
            defaultValue={centavosToPesosNumber(row.original.gross_centavos).toFixed(2)}
            onChange={(e) => patchGross(row.original.id, e.target.value)}
          />
        ),
      },
      {
        accessorKey: 'include_in_books',
        header: 'Include / Tag',
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Switch
              checked={row.original.include_in_books}
              disabled={watermarkLocked}
              onCheckedChange={(checked) =>
                patchRow('bookkeeping_entries', row.original.id, { include_in_books: checked })
              }
            />
            {!watermarkLocked &&
              row.original.flow_direction === 'OUTGOING' &&
              !row.original.is_informal_cash && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid={`palengke-cash-btn-${row.original.id}`}
                  onClick={() =>
                    patchRow('bookkeeping_entries', row.original.id, { is_informal_cash: true }, true)
                  }
                >
                  Palengke Cash
                </Button>
              )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId, watermarkLocked],
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#52627A]">
          {rows.length} {rows.length === 1 ? 'entry' : 'entries'} ·{' '}
          <span className="font-display tabular-nums font-bold text-[#0F1D30] ledger-double-rule">
            {formatPhp(totalIncluded)}
          </span>
        </p>
        <SaveStatusBadge state={saveState} />
      </div>

      {isDesktop ? (
        <TanStackStickyTable data={rows} columns={columns} firstColWidth="min-w-[220px]" />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r, idx) => (
            <div key={r.id} className="cattleya-sheet rounded-[5px] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAF3] pb-2">
                <span className="tabular-nums text-xs font-medium text-[#52627A]">
                  #{idx + 1} · {formatManilaShortDate(r.transaction_date)} ·{' '}
                  {DOCUMENT_CATEGORY_MAP[r.document_category]?.label ?? 'Document'}
                </span>
                <BookkeepingLedgerMark r={r} />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`entry-merchant-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                  Counterparty / Merchant
                </Label>
                <Input
                  id={`entry-merchant-${r.id}`}
                  className="w-full"
                  disabled={watermarkLocked}
                  defaultValue={r.merchant_or_counterparty}
                  data-testid={`entry-merchant-${r.id}`}
                  onChange={(e) => patchCounterparty(r.id, e.target.value)}
                />
              </div>

              <div className="flex items-end justify-between gap-3">
                <div className="flex-1 min-w-0 space-y-1">
                  <Label htmlFor={`entry-gross-${r.id}`} className="text-[11px] font-medium text-[#52627A]">
                    Gross (₱)
                  </Label>
                  <Input
                    id={`entry-gross-${r.id}`}
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    disabled={watermarkLocked}
                    data-testid={`entry-gross-${r.id}`}
                    defaultValue={centavosToPesosNumber(r.gross_centavos).toFixed(2)}
                    onChange={(e) => patchGross(r.id, e.target.value)}
                  />
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0 pb-1">
                  <span className="text-[11px] font-medium text-[#52627A]">Include</span>
                  <Switch
                    checked={r.include_in_books}
                    disabled={watermarkLocked}
                    onCheckedChange={(checked) =>
                      patchRow('bookkeeping_entries', r.id, { include_in_books: checked })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52627A] pt-0.5">
                <span>
                  {r.coa_code} · {CHART_OF_ACCOUNTS[r.coa_code]?.name ?? 'Account'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {PAYMENT_CHANNEL_LABELS[r.payment_channel] ?? 'Cash'}
                    {r.document_number ? (
                      <>
                        {' · '}
                        <span className="font-serial">{r.document_number}</span>
                      </>
                    ) : null}
                  </span>
                  {!watermarkLocked && r.flow_direction === 'OUTGOING' && !r.is_informal_cash && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`palengke-cash-btn-${r.id}`}
                      onClick={() =>
                        patchRow('bookkeeping_entries', r.id, { is_informal_cash: true }, true)
                      }
                    >
                      Palengke Cash
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
