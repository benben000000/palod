import { NextRequest, NextResponse } from 'next/server';
import { isGeminiConfigured } from '@/lib/ai/gemini-client';
import {
  MAX_DEMO_FILES,
  MAX_DEMO_PDF_PAGES,
  MAX_DEMO_RUNS,
  MAX_DEMO_TOTAL_BYTES,
  readDemoRunsUsed,
} from '@/lib/demo/demo-quota';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const runsUsed = readDemoRunsUsed(req);
  return NextResponse.json({
    runs_used: runsUsed,
    runs_remaining: Math.max(0, MAX_DEMO_RUNS - runsUsed),
    max_runs: MAX_DEMO_RUNS,
    gemini_live: isGeminiConfigured(),
    limits: {
      max_files: MAX_DEMO_FILES,
      max_pdf_pages: MAX_DEMO_PDF_PAGES,
      max_bytes: MAX_DEMO_TOTAL_BYTES,
    },
  });
}
