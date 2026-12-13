import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { POST as demoResetPost } from '@/app/api/demo/reset/route';
import { POST as demoRunPost } from '@/app/api/demo/run/route';
import { GET as demoStatusGet } from '@/app/api/demo/status/route';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { MAX_DEMO_RUNS } from '@/lib/demo/demo-quota';
import { runStaticHygieneChecks } from './e2e/static-hygiene';

const VALID_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
  0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

function extractDemoCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = /tingi_demo_quota=([^;]+)/.exec(raw);
  return match ? `tingi_demo_quota=${match[1]}` : '';
}

describe('Teaser Demo Mode (/demo & /api/demo/*)', () => {
  beforeEach(() => {
    process.env.TINGI_SANDBOX_MODE = 'true';
    resetRateLimitStoreForTests();
  });

  it('DEMO-01: enforces 3-run limit, verifies magic bytes on real uploads, and resets cleanly via /api/demo/reset', async () => {
    const status0 = await (await demoStatusGet(new NextRequest('http://localhost:3000/api/demo/status'))).json() as {
      runs_remaining: number;
      max_runs: number;
    };
    expect(status0.max_runs).toBe(MAX_DEMO_RUNS);
    expect(status0.runs_remaining).toBe(3);

    // Reject spoofed executable pretending to be CSV
    const spoofForm = new FormData();
    spoofForm.append('desk', 'accountant');
    spoofForm.append('files', new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00])], 'evil.csv', { type: 'text/csv' }));
    const spoofRes = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', { method: 'POST', body: spoofForm }),
    );
    expect(spoofRes.status).toBe(415);

    // Run 1: Real JPEG receipt on Resibo Bookkeeping
    const f1 = new FormData();
    f1.append('desk', 'accountant');
    f1.append('accountant_mode', 'bookkeeping');
    f1.append('files', new File([VALID_JPEG], 'sm-receipt.jpg', { type: 'image/jpeg' }));
    const r1 = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', { method: 'POST', body: f1 }),
    );
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { runs_remaining: number; files_processed: string[] };
    expect(j1.runs_remaining).toBe(2);
    expect(j1.files_processed).toEqual(['sm-receipt.jpg']);
    let cookie = extractDemoCookie(r1);
    expect(cookie).toContain('tingi_demo_quota=');

    // Run 2: Payroll Pro real DTR upload
    const f2 = new FormData();
    f2.append('desk', 'payroll');
    f2.append('files', new File([VALID_JPEG], 'dtr-clean.jpg', { type: 'image/jpeg' }));
    const r2 = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', {
        method: 'POST',
        headers: { cookie },
        body: f2,
      }),
    );
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as { runs_remaining: number }).runs_remaining).toBe(1);
    cookie = extractDemoCookie(r2);

    // Run 3: Legal Shield 1-Click Sample
    const f3 = new FormData();
    f3.append('desk', 'legal');
    f3.append('use_sample', 'true');
    const r3 = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', {
        method: 'POST',
        headers: { cookie },
        body: f3,
      }),
    );
    expect(r3.status).toBe(200);
    expect(((await r3.json()) as { runs_remaining: number }).runs_remaining).toBe(0);
    cookie = extractDemoCookie(r3);

    // Run 4: Blocked at 429 DEMO limit
    const f4 = new FormData();
    f4.append('desk', 'socmed');
    f4.append('use_sample', 'true');
    const r4 = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', {
        method: 'POST',
        headers: { cookie },
        body: f4,
      }),
    );
    expect(r4.status).toBe(429);

    // Reset restores 3 / 3 runs
    const resetRes = await demoResetPost(
      new NextRequest('http://localhost:3000/api/demo/reset', {
        method: 'POST',
        headers: { cookie },
      }),
    );
    expect(resetRes.status).toBe(200);
    cookie = extractDemoCookie(resetRes);

    // Run 4 now succeeds on Presyo & Benta
    const r5 = await demoRunPost(
      new NextRequest('http://localhost:3000/api/demo/run', {
        method: 'POST',
        headers: { cookie },
        body: f4,
      }),
    );
    expect(r5.status).toBe(200);
    expect(((await r5.json()) as { runs_remaining: number }).runs_remaining).toBe(2);

    expect(runStaticHygieneChecks(process.cwd())).toEqual([]);
  });
});
