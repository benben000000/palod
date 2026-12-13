'use client';

import React, { useRef, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { PDFDocument } from 'pdf-lib';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  Play,
  Trash2,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { FileInput, Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { buildBookkeepingSampleFiles } from '@/lib/bookkeeping/sample-fixtures';
import {
  DOCUMENT_CATEGORY_CATALOG,
  DOCUMENT_CATEGORY_MAP,
  type DocumentCategoryCatalogItem,
  type DocumentCategoryCode,
  type FlowDirection,
} from '@/lib/engines/bookkeeping-types';

export interface BookkeepingQueuedItem {
  localId: string;
  category: DocumentCategoryCode;
  file: File;
  filename: string;
  mimeType: string;
  byteSize: number;
  pageCount: number;
  csvRowCount: number;
  sha256: string;
}

export interface OpeningBalancesFormState {
  cash_on_hand: string;
  bank_balance: string;
  ewallet_balance: string;
  ar_balance: string;
  ap_balance: string;
}

const FLOW_GROUPS: Array<{
  direction: FlowDirection;
  title: string;
  subtitle: string;
}> = [
  {
    direction: 'INCOMING',
    title: 'Incoming Documents (Sales & Collections)',
    subtitle: 'Invoices, official/collection receipts, POS Z-readings, and marketplace payouts.',
  },
  {
    direction: 'OUTGOING',
    title: 'Outgoing Documents (Purchases, Expenses & Payroll)',
    subtitle: 'Supplier bills, retail/fuel receipts, utilities/rent, and payroll statutory proofs.',
  },
  {
    direction: 'TREASURY',
    title: 'Treasury, Inventory & Fixed Assets',
    subtitle: 'Bank and GCash/Maya statements plus inventory and equipment schedules.',
  },
  {
    direction: 'PRIOR',
    title: 'Prior-Period Tax & Opening Balances',
    subtitle: 'Previous BIR returns or carried-forward trial balance figures.',
  },
];

const MAX_FILES = 30;
const MAX_PDF_PAGES = 15;
const MAX_CSV_ROWS = 5000;

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function estimateBookkeepingCredits(items: BookkeepingQueuedItem[]): number {
  return items.reduce(
    (sum, item) =>
      sum + (item.mimeType === 'text/csv' ? Math.max(1, Math.ceil(item.csvRowCount / 100)) : item.pageCount),
    0,
  );
}

function CategoryChecklistRow({
  category,
  checked,
  queuedForCategory,
  disabled,
  onToggle,
  onFilesSelected,
  onRemoveItem,
}: {
  category: DocumentCategoryCatalogItem;
  checked: boolean;
  queuedForCategory: BookkeepingQueuedItem[];
  disabled?: boolean;
  onToggle: (checked: boolean) => void;
  onFilesSelected: (cat: DocumentCategoryCode, files: FileList | null) => void;
  onRemoveItem: (localId: string) => void;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const acceptsImages = category.accepted_mime_types.some((m) => m.startsWith('image/'));

  return (
    <div
      className={`rounded-[5px] border p-3 transition-colors ${
        checked ? 'border-[#1D3557] bg-[#F8FAFC]' : 'border-[#D5DFEC] bg-white'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={`check-${category.code}`}
          data-testid={`doc-check-${category.code}`}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onToggle}
          aria-label={category.label}
        />
        <div className="min-w-0 flex-1 space-y-1 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <Label
              htmlFor={`check-${category.code}`}
              className="text-sm font-bold text-[#0F1D30] cursor-pointer leading-snug"
            >
              {category.label}
            </Label>
            {queuedForCategory.length > 0 && (
              <Badge variant="default">{queuedForCategory.length} queued</Badge>
            )}
          </div>
          <p className="text-xs text-[#52627A] leading-relaxed">{category.description}</p>
          <p className="text-[11px] font-medium text-[#1D3557] leading-relaxed">
            Why needed: {category.why_needed}
          </p>
        </div>
      </div>

      {checked && (
        <div className="mt-3 space-y-2.5 border-t border-dashed border-[#C5D2E3] pt-3 pl-0 sm:pl-12">
          <FileInput
            ref={pickerRef}
            data-testid={`doc-upload-${category.code}`}
            accept={category.accepted_mime_types.join(',')}
            multiple
            disabled={disabled}
            onChange={(e) => {
              onFilesSelected(category.code, e.target.files);
              e.target.value = '';
            }}
          />
          {acceptsImages && (
            <FileInput
              ref={cameraRef}
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              disabled={disabled}
              onChange={(e) => {
                onFilesSelected(category.code, e.target.files);
                e.target.value = '';
              }}
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={() => pickerRef.current?.click()}
            >
              <FileText className="h-4 w-4" /> Choose Files
            </Button>
            {acceptsImages && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => cameraRef.current?.click()}
              >
                <Camera className="h-4 w-4" /> Take Photo
              </Button>
            )}
            <span className="text-[11px] text-[#52627A]">
              {category.accepted_mime_types.includes('text/csv')
                ? 'JPG, PNG, WEBP, PDF, or CSV'
                : 'JPG, PNG, WEBP, or PDF'}
            </span>
          </div>

          {queuedForCategory.length > 0 && (
            <div className="divide-y divide-[#E3EAF3] rounded-[5px] border border-[#D5DFEC] bg-white">
              {queuedForCategory.map((item) => (
                <div
                  key={item.localId}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#52627A]" />
                    <span className="truncate font-medium text-[#0F1D30]">{item.filename}</span>
                    <span className="shrink-0 tabular-nums text-[11px] text-[#52627A]">
                      {item.mimeType === 'application/pdf'
                        ? `${item.pageCount} pg`
                        : item.mimeType === 'text/csv'
                          ? `${item.csvRowCount} rows`
                          : `${Math.max(1, Math.round(item.byteSize / 1024))} KB`}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    aria-label={`Remove ${item.filename}`}
                    onClick={() => onRemoveItem(item.localId)}
                  >
                    <Trash2 className="h-4 w-4 text-[#52627A]" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function DocumentChecklist({
  checkedCategories,
  onCheckedCategoriesChange,
  queuedItems,
  onQueuedItemsChange,
  periodStart,
  onPeriodStartChange,
  periodEnd,
  onPeriodEndChange,
  openingBalances,
  onOpeningBalancesChange,
  carriedForwardHints,
  availableCredits,
  running,
  onRun,
  onPreviewKaliwaan,
}: {
  checkedCategories: DocumentCategoryCode[];
  onCheckedCategoriesChange: (next: DocumentCategoryCode[]) => void;
  queuedItems: BookkeepingQueuedItem[];
  onQueuedItemsChange: (next: BookkeepingQueuedItem[]) => void;
  periodStart: string;
  onPeriodStartChange: (v: string) => void;
  periodEnd: string;
  onPeriodEndChange: (v: string) => void;
  openingBalances: OpeningBalancesFormState;
  onOpeningBalancesChange: (next: OpeningBalancesFormState) => void;
  carriedForwardHints?: OpeningBalancesFormState;
  availableCredits: number;
  running: boolean;
  onRun: () => void;
  onPreviewKaliwaan?: () => void;
}) {
  const [validationError, setValidationError] = useState<string | null>(null);
  const [processingHint, setProcessingHint] = useState<string | null>(null);
  const [showPeriodOptions, setShowPeriodOptions] = useState(false);

  function toggleCategory(code: DocumentCategoryCode, nextChecked: boolean) {
    if (nextChecked) {
      if (!checkedCategories.includes(code)) {
        onCheckedCategoriesChange([...checkedCategories, code]);
      }
    } else {
      onCheckedCategoriesChange(checkedCategories.filter((c) => c !== code));
      onQueuedItemsChange(queuedItems.filter((item) => item.category !== code));
    }
  }

  async function handleFilesSelected(category: DocumentCategoryCode, fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setValidationError(null);

    const catSpec = DOCUMENT_CATEGORY_MAP[category];
    const next = [...queuedItems];

    for (const rawFile of Array.from(fileList)) {
      if (next.length >= MAX_FILES) {
        setValidationError(`Batch cap reached: maximum ${MAX_FILES} files allowed per run.`);
        break;
      }

      const lower = rawFile.name.toLowerCase().trim();
      const rawType = rawFile.type.toLowerCase();

      if (
        lower.endsWith('.heic') ||
        lower.endsWith('.heif') ||
        rawType === 'image/heic' ||
        rawType === 'image/heif'
      ) {
        setValidationError(
          'iPhone HEIC photo detected — please convert to JPG or switch Camera format to Most Compatible.',
        );
        continue;
      }

      if (lower.endsWith('.svg') || lower.endsWith('.svgz') || rawType === 'image/svg+xml') {
        setValidationError(`SVG files are not permitted for document uploads (${rawFile.name}).`);
        continue;
      }

      let processedFile = rawFile;
      let mimeType =
        rawFile.type ||
        (lower.endsWith('.csv')
          ? 'text/csv'
          : lower.endsWith('.pdf')
            ? 'application/pdf'
            : lower.endsWith('.png')
              ? 'image/png'
              : lower.endsWith('.webp')
                ? 'image/webp'
                : 'image/jpeg');
      let pageCount = 1;
      let csvRowCount = 0;

      if (mimeType.startsWith('image/')) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
          setValidationError(`Unsupported image type (${rawFile.name}). Use JPG, PNG, or WEBP.`);
          continue;
        }
        setProcessingHint(`Compressing ${rawFile.name}...`);
        try {
          if (rawFile.size > 350_000) {
            processedFile = await imageCompression(rawFile, {
              maxWidthOrHeight: 2048,
              initialQuality: 0.82,
              maxSizeMB: 2,
              useWebWorker: false,
            });
          }
        } catch {
          processedFile = rawFile;
        }
      } else if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
        mimeType = 'application/pdf';
        try {
          const pdfDoc = await PDFDocument.load(await rawFile.arrayBuffer(), {
            ignoreEncryption: false,
          });
          pageCount = pdfDoc.getPageCount();
          const currentPdfPages = next
            .filter((item) => item.mimeType === 'application/pdf')
            .reduce((sum, item) => sum + item.pageCount, 0);
          if (pageCount > MAX_PDF_PAGES || currentPdfPages + pageCount > MAX_PDF_PAGES) {
            setValidationError(
              `"${rawFile.name}" (${pageCount} pages) exceeds the max ${MAX_PDF_PAGES} PDF pages allowed per run.`,
            );
            continue;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          setValidationError(
            msg.includes('encrypt')
              ? `"${rawFile.name}" is password-protected. Please print/save an unlocked PDF copy first.`
              : `"${rawFile.name}" could not be read as a valid PDF.`,
          );
          continue;
        }
      } else if (mimeType === 'text/csv' || lower.endsWith('.csv')) {
        mimeType = 'text/csv';
        if (!catSpec.accepted_mime_types.includes('text/csv')) {
          setValidationError(
            `CSV statements are not accepted under ${catSpec.label}. Upload JPG, PNG, WEBP, or PDF instead.`,
          );
          continue;
        }
        const text = await rawFile.text();
        csvRowCount = Math.max(1, text.split(/\r?\n/).filter((line) => line.trim()).length - 1);
        if (csvRowCount > MAX_CSV_ROWS) {
          setValidationError(
            `"${rawFile.name}" has ${csvRowCount} rows. Max ${MAX_CSV_ROWS.toLocaleString('en-US')} CSV rows allowed per run.`,
          );
          continue;
        }
      } else {
        setValidationError(`Unsupported file type: ${rawFile.name}`);
        continue;
      }

      if (!catSpec.accepted_mime_types.includes(mimeType)) {
        setValidationError(`"${rawFile.name}" is not a supported format for ${catSpec.label}.`);
        continue;
      }

      const sha256 = await computeSha256Hex(processedFile);
      next.push({
        localId: crypto.randomUUID(),
        category,
        file: processedFile,
        filename: rawFile.name,
        mimeType,
        byteSize: processedFile.size,
        pageCount,
        csvRowCount,
        sha256,
      });
    }

    setProcessingHint(null);
    if (!checkedCategories.includes(category)) {
      onCheckedCategoriesChange([...checkedCategories, category]);
    }
    onQueuedItemsChange(next);
  }

  async function handleLoadSample() {
    setValidationError(null);
    setProcessingHint('Loading realistic PH MSME sample bundle...');
    try {
      const samples = buildBookkeepingSampleFiles();
      const nextItems: BookkeepingQueuedItem[] = [];
      const nextCats = new Set<DocumentCategoryCode>();

      for (const s of samples) {
        const sha256 = await computeSha256Hex(s.file);
        nextCats.add(s.category);
        nextItems.push({
          localId: crypto.randomUUID(),
          category: s.category,
          file: s.file,
          filename: s.filename,
          mimeType: s.mimeType,
          byteSize: s.file.size,
          pageCount: s.pageCount,
          csvRowCount: s.csvRowCount,
          sha256,
        });
      }

      onCheckedCategoriesChange(Array.from(nextCats));
      onQueuedItemsChange(nextItems);
    } finally {
      setProcessingHint(null);
    }
  }

  const estimated = estimateBookkeepingCredits(queuedItems);
  const insufficient = estimated > availableCredits;

  return (
    <Card className="cattleya-sheet">
      <CardHeader className="border-b border-[#E3EAF3] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle>MSME Bookkeeping Document Checklist</CardTitle>
            <p className="text-xs text-[#52627A] mt-1">
              Check every document type you have, upload your batch, and close your books in 1 click.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={running}
            data-testid="load-bookkeeping-sample-btn"
            onClick={() => void handleLoadSample()}
          >
            Load Sample MSME Batch
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-[#52627A]">
          <span>1 cr / image</span>
          <span>1 cr / PDF page (max 15)</span>
          <span>1 cr / 100 CSV rows (max 5,000)</span>
          <span className="text-[#1D3557] font-semibold">0 cr edits & exports</span>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 pt-4">
        {validationError && (
          <Alert variant="destructive">
            <AlertDescription>{validationError}</AlertDescription>
          </Alert>
        )}

        {processingHint && <p className="text-xs font-medium text-[#1D3557]">{processingHint}</p>}

        {FLOW_GROUPS.map((group) => {
          const items = DOCUMENT_CATEGORY_CATALOG.filter(
            (item) => item.flow_direction === group.direction,
          );
          return (
            <section key={group.direction} className="space-y-2.5">
              <div className="border-b border-[#E3EAF3] pb-1.5">
                <h2 className="font-display text-sm font-bold text-[#1D3557]">{group.title}</h2>
                <p className="text-xs text-[#52627A]">{group.subtitle}</p>
              </div>
              <div className="space-y-2.5">
                {items.map((cat) => (
                  <CategoryChecklistRow
                    key={cat.code}
                    category={cat}
                    checked={checkedCategories.includes(cat.code)}
                    queuedForCategory={queuedItems.filter((q) => q.category === cat.code)}
                    disabled={running}
                    onToggle={(nextChecked) => toggleCategory(cat.code, nextChecked)}
                    onFilesSelected={(catCode, files) => void handleFilesSelected(catCode, files)}
                    onRemoveItem={(localId) =>
                      onQueuedItemsChange(queuedItems.filter((q) => q.localId !== localId))
                    }
                  />
                ))}
              </div>
            </section>
          );
        })}

        {/* Optional Period & Opening Balances */}
        <div className="rounded-[5px] border border-[#D5DFEC] bg-[#F8FAFC] p-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-between px-1 text-xs font-semibold text-[#1D3557]"
            onClick={() => setShowPeriodOptions((prev) => !prev)}
          >
            <span>Optional Period Dates & Opening Balances</span>
            {showPeriodOptions ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </Button>

          {showPeriodOptions && (
            <div className="mt-3 space-y-3 border-t border-dashed border-[#C5D2E3] pt-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="period-start" className="text-xs text-[#52627A]">
                    Period Start
                  </Label>
                  <Input
                    id="period-start"
                    type="date"
                    className="tabular-nums"
                    value={periodStart}
                    onChange={(e) => onPeriodStartChange(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="period-end" className="text-xs text-[#52627A]">
                    Period End
                  </Label>
                  <Input
                    id="period-end"
                    type="date"
                    className="tabular-nums"
                    value={periodEnd}
                    onChange={(e) => onPeriodEndChange(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="ob-cash" className="text-xs text-[#52627A]">
                    Opening Cash (₱)
                  </Label>
                  <Input
                    id="ob-cash"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    placeholder={carriedForwardHints?.cash_on_hand || 'Auto from profile'}
                    value={openingBalances.cash_on_hand}
                    onChange={(e) =>
                      onOpeningBalancesChange({ ...openingBalances, cash_on_hand: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ob-bank" className="text-xs text-[#52627A]">
                    Opening Bank (₱)
                  </Label>
                  <Input
                    id="ob-bank"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    placeholder={carriedForwardHints?.bank_balance || 'Auto from profile'}
                    value={openingBalances.bank_balance}
                    onChange={(e) =>
                      onOpeningBalancesChange({ ...openingBalances, bank_balance: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ob-ewallet" className="text-xs text-[#52627A]">
                    Opening E-Wallet (₱)
                  </Label>
                  <Input
                    id="ob-ewallet"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    placeholder={carriedForwardHints?.ewallet_balance || 'Auto from profile'}
                    value={openingBalances.ewallet_balance}
                    onChange={(e) =>
                      onOpeningBalancesChange({
                        ...openingBalances,
                        ewallet_balance: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ob-ar" className="text-xs text-[#52627A]">
                    Opening AR (₱)
                  </Label>
                  <Input
                    id="ob-ar"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    placeholder={carriedForwardHints?.ar_balance || 'Auto from profile'}
                    value={openingBalances.ar_balance}
                    onChange={(e) =>
                      onOpeningBalancesChange({ ...openingBalances, ar_balance: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ob-ap" className="text-xs text-[#52627A]">
                    Opening AP (₱)
                  </Label>
                  <Input
                    id="ob-ap"
                    type="number"
                    step="0.01"
                    className="tabular-nums"
                    placeholder={carriedForwardHints?.ap_balance || 'Auto from profile'}
                    value={openingBalances.ap_balance}
                    onChange={(e) =>
                      onOpeningBalancesChange({ ...openingBalances, ap_balance: e.target.value })
                    }
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {queuedItems.length > 0 && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-y border-[#D5DFEC] py-2.5 px-2 tabular-nums text-xs font-semibold ${
              insufficient ? 'bg-[#FFFDF5] text-[#5C3D00]' : 'text-[#1D3557]'
            }`}
            data-testid="credit-preview-bar"
          >
            <span>
              Estimated Cost: {estimated} Credits ({queuedItems.length}{' '}
              {queuedItems.length === 1 ? 'file' : 'files'})
            </span>
            <span>
              {insufficient
                ? `Need ${estimated - availableCredits} cr more`
                : `${availableCredits - estimated} cr left after run`}
            </span>
          </div>
        )}

        {onPreviewKaliwaan &&
          queuedItems.length > 0 &&
          queuedItems.every((item) => item.mimeType === 'text/csv') && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={running}
              data-testid="preview-kaliwaan-btn"
              onClick={onPreviewKaliwaan}
            >
              Preview Kaliwaan Variance · 0 Credits (Watermarked)
            </Button>
          )}

        <Button
          type="button"
          className="w-full"
          disabled={running || queuedItems.length === 0}
          data-testid="run-bookkeeping-btn"
          onClick={onRun}
        >
          <Play className="h-4 w-4" />
          {running
            ? 'Processing Books...'
            : queuedItems.length > 0
              ? `Process Books in 1 Click · ${estimated} Credits`
              : 'Select & Upload Documents to Process'}
        </Button>
      </CardContent>
    </Card>
  );
}
