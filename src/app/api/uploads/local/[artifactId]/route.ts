import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  getSandboxDb,
  getSandboxStorageDir,
  requireAuthenticatedUser,
  type UploadedArtifactRecord,
} from '@/lib/bouncer/data-adapter';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ artifactId: string }> },
) {
  try {
    if (!isSandboxMode()) {
      return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Not available' } }, { status: 404 });
    }
    const user = await requireAuthenticatedUser();
    const { artifactId } = await context.params;
    const db = await getSandboxDb();
    const res = await db.query<UploadedArtifactRecord>(
      `SELECT * FROM public.uploaded_artifacts WHERE id = $1::uuid`,
      [artifactId],
    );
    const artifact = res.rows[0];
    if (!artifact || artifact.user_id !== user.id) {
      throw new TingiApiError('FORBIDDEN', 'Artifact not found or access denied.');
    }

    const bytes = new Uint8Array(await req.arrayBuffer());
    const destPath = path.join(getSandboxStorageDir(), artifact.storage_path);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, bytes);
    return NextResponse.json({ ok: true, byte_size: bytes.byteLength });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
