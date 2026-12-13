'use client';

import React, { useRef, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { PDFDocument } from 'pdf-lib';
import { Camera, FileSpreadsheet, FileText, Trash2, UploadCloud } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FileInput } from '@/components/ui/input';

export type SamplePresetKind = 'receipts' | 'bank-csv' | 'product-photos' | 'dtr';

const SAMPLE_JPEG_BASE = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
  0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

function makeSampleJpeg(name: string, saltByte: number): File {
  const bytes = new Uint8Array(SAMPLE_JPEG_BASE.length + 1);
  bytes.set(SAMPLE_JPEG_BASE.subarray(0, SAMPLE_JPEG_BASE.length - 2), 0);
  bytes[SAMPLE_JPEG_BASE.length - 2] = 0xfe;
  bytes[SAMPLE_JPEG_BASE.length - 1] = saltByte & 0xff;
  // Re-append EOI
  const full = new Uint8Array(bytes.length + 2);
  full.set(bytes, 0);
  full[bytes.length] = 0xff;
  full[bytes.length + 1] = 0xd9;
  return new File([full], name, { type: 'image/jpeg' });
}

function buildPresetFiles(kind: SamplePresetKind | 'dtr-missing'): File[] {
  if (kind === 'receipts') {
    return [
      makeSampleJpeg('sm-supermarket-receipt.jpg', 11),
      makeSampleJpeg('petron-fuel-receipt.jpg', 22),
      makeSampleJpeg('meralco-bill-mismatch.jpg', 33),
    ];
  }
  if (kind === 'bank-csv') {
    const csv = [
      'transaction_date,description,reference_no,debit_php,credit_php,running_balance_php',
      '2026-11-30,GCash QR Merchant Payment - SM Supermarket Makati,GC-SM101,1120.00,0.00,24500.00',
      '2026-11-30,Shopee COD Settlement Payout,SHP-PAY88,0.00,8500.00,33000.00',
      '2026-11-30,Petron EDSA Fuel Fleet Card,PTR-552,1680.00,0.00,31320.00',
      '2026-11-30,Meralco Bayad Center Bills Pay,MBP-904,4480.00,0.00,26840.00',
    ].join('\n');
    return [new File([csv], 'gcash-statement-sample.csv', { type: 'text/csv' })];
  }
  if (kind === 'product-photos') {
    return [
      makeSampleJpeg('product-hero.jpg', 44),
      makeSampleJpeg('product-bundle.jpg', 55),
    ];
  }
  if (kind === 'dtr-missing') {
    return [makeSampleJpeg('dtr-missing-punch.jpg', 66)];
  }
  return [makeSampleJpeg('dtr-workweek-clean.jpg', 77)];
}

export interface QueuedFileItem {
  localId: string;
  file: File;
  filename: string;
  mimeType: string;
  byteSize: number;
  pageCount: number;
  csvRowCount: number;
  sha256: string;
}

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function BatchDropzone({
  accept,
  maxFiles = 20,
  allowCsv = false,
  samplePreset,
  unitLabel,
  estimateCredits,
  availableCredits,
  queuedFiles,
  onFilesChange,
  disabled,
}: {
  accept: string;
  maxFiles?: number;
  allowCsv?: boolean;
  samplePreset?: SamplePresetKind;
  unitLabel: string;
  estimateCredits: (files: QueuedFileItem[]) => number;
  availableCredits: number;
  queuedFiles: QueuedFileItem[];
  onFilesChange: (files: QueuedFileItem[]) => void;
  disabled?: boolean;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [processingHint, setProcessingHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSelectedFiles(fileList: FileList | File[] | null) {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const next: QueuedFileItem[] = [...queuedFiles];

    for (const rawFile of Array.from(fileList)) {
      if (next.length >= maxFiles) {
        setError(`Batch cap reached: maximum ${maxFiles} files per run.`);
        break;
      }

      const lower = rawFile.name.toLowerCase();
      if (lower.endsWith('.heic') || lower.endsWith('.heif')) {
        setError('iPhone HEIC photo detected — please convert to JPG or switch Camera format to Most Compatible.');
        continue;
      }

      let processedFile = rawFile;
      let mimeType =
        rawFile.type ||
        (lower.endsWith('.csv') ? 'text/csv' : lower.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
      let pageCount = 1;
      let csvRowCount = 0;

      if (mimeType.startsWith('image/')) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
          setError(`Unsupported image type (${rawFile.name}). Use JPG, PNG, or WEBP.`);
          continue;
        }
        setProcessingHint(`Compressing ${rawFile.name} (${(rawFile.size / 1024 / 1024).toFixed(1)} MB)...`);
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
          const pdfDoc = await PDFDocument.load(await rawFile.arrayBuffer(), { ignoreEncryption: false });
          pageCount = pdfDoc.getPageCount();
          if (pageCount > 15) {
            setError(`"${rawFile.name}" has ${pageCount} pages. Max 15 PDF pages allowed per run.`);
            continue;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          setError(
            msg.includes('encrypt')
              ? `"${rawFile.name}" is password-protected. Please print/save an unlocked PDF copy first.`
              : `"${rawFile.name}" could not be read as a valid PDF.`,
          );
          continue;
        }
      } else if (allowCsv && (mimeType === 'text/csv' || lower.endsWith('.csv'))) {
        mimeType = 'text/csv';
        const text = await rawFile.text();
        csvRowCount = Math.max(1, text.split(/\r?\n/).filter((l) => l.trim()).length - 1);
        if (csvRowCount > 1000) {
          setError(`"${rawFile.name}" has ${csvRowCount} rows. Max 1,000 CSV rows per run.`);
          continue;
        }
      } else {
        setError(`Unsupported file: ${rawFile.name}`);
        continue;
      }

      const sha256 = await computeSha256Hex(processedFile);
      next.push({
        localId: crypto.randomUUID(),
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
    onFilesChange(next);
  }

  const estimated = estimateCredits(queuedFiles);
  const insufficient = estimated > availableCredits;

  return (
    <div className="space-y-3">
      <FileInput
        ref={cameraRef}
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        disabled={disabled}
        onChange={(e) => {
          void handleSelectedFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <FileInput
        ref={pickerRef}
        accept={accept}
        multiple={maxFiles > 1}
        disabled={disabled}
        data-testid="dropzone-file-input"
        onChange={(e) => {
          void handleSelectedFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="rounded-[6px] border border-dashed border-[#B7C6DA] bg-[#F4F6F9] p-4 text-center space-y-3">
        <UploadCloud className="mx-auto h-6 w-6 text-[#1D3557]" />
        <p className="text-sm font-semibold text-[#0F1D30]">
          {allowCsv ? 'Upload photos, PDFs, or CSV' : 'Upload photos or PDFs'}
        </p>
        <div className="flex flex-col sm:flex-row gap-2 justify-center">
          <Button type="button" variant="outline" onClick={() => cameraRef.current?.click()} disabled={disabled}>
            <Camera className="h-4 w-4" /> Take Photo
          </Button>
          <Button type="button" variant="secondary" onClick={() => pickerRef.current?.click()} disabled={disabled}>
            <FileText className="h-4 w-4" /> Choose Files
          </Button>
          {samplePreset && samplePreset !== 'dtr' && (
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              data-testid="load-sample-btn"
              onClick={() => void handleSelectedFiles(buildPresetFiles(samplePreset))}
            >
              Use Sample
            </Button>
          )}
          {samplePreset === 'dtr' && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                data-testid="load-sample-btn"
                onClick={() => void handleSelectedFiles(buildPresetFiles('dtr'))}
              >
                Sample DTR
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                data-testid="load-sample-missing-btn"
                onClick={() => void handleSelectedFiles(buildPresetFiles('dtr-missing'))}
              >
                Sample Missing Punch
              </Button>
            </>
          )}
        </div>
      </div>

      {processingHint && <p className="text-xs font-medium text-[#1D3557]">{processingHint}</p>}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {queuedFiles.length > 0 && (
        <div className="space-y-2">
          <div className="divide-y divide-[#E3EAF3] rounded-[5px] border border-[#D5DFEC] bg-white">
            {queuedFiles.map((f) => (
              <div key={f.localId} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#52627A]" />
                  <span className="truncate font-medium text-[#0F1D30]">{f.filename}</span>
                  <span className="shrink-0 tabular-nums text-[11px] text-[#52627A]">
                    {f.mimeType === 'application/pdf'
                      ? `${f.pageCount} pg`
                      : f.mimeType === 'text/csv'
                        ? `${f.csvRowCount} rows`
                        : `${Math.max(1, Math.round(f.byteSize / 1024))} KB`}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${f.filename}`}
                  onClick={() => onFilesChange(queuedFiles.filter((q) => q.localId !== f.localId))}
                >
                  <Trash2 className="h-4 w-4 text-[#52627A]" />
                </Button>
              </div>
            ))}
          </div>

          <div
            className={`flex items-center justify-between border-y border-[#D5DFEC] py-2 px-1 tabular-nums text-xs font-semibold ${
              insufficient ? 'bg-[#FFFDF5] text-[#5C3D00]' : 'text-[#1D3557]'
            }`}
            data-testid="credit-preview-bar"
          >
            <span>Estimated Cost: {estimated} Credits</span>
            <span>
              {insufficient
                ? `Need ${estimated - availableCredits} cr`
                : `${availableCredits - estimated} cr left`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
