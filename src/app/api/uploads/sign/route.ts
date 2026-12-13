import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { ALLOWED_MIME_TYPES } from '@/lib/bouncer/magic-bytes';
import {
  createSignedUploadUrlForPath,
  ensureWorkspaceOwned,
  registerArtifactUpload,
  requireAuthenticatedUser,
  requireBusinessProfile,
} from '@/lib/bouncer/data-adapter';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const SignUploadSchema = z.object({
  workspace_id: z.string().uuid().optional(),
  agent_code: z.enum(['accountant', 'socmed', 'payroll', 'legal']),
  files: z
    .array(
      z.object({
        filename: z.string().min(1).max(200),
        mime_type: z.string().min(1),
        byte_size: z.number().int().positive().max(10 * 1024 * 1024, 'Maximum 10 MB per file.'),
        page_count: z.number().int().min(1).max(15, 'Maximum 15 PDF pages allowed per run.').default(1),
        sha256: z.string().min(16).max(128),
      }),
    )
    .min(1)
    .max(30, 'Maximum 30 files allowed per batch.'),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    await requireBusinessProfile(user.id);
    const body = await req.json();
    const parsed = SignUploadSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const msg = issue?.message ?? 'Invalid file batch';
      const isBatchLimit =
        issue?.code === 'too_big' &&
        (issue.path[0] === 'files' || issue.path.includes('page_count') || issue.path.includes('byte_size'));
      if (isBatchLimit) {
        throw new TingiApiError('BATCH_LIMIT_EXCEEDED', msg);
      }
      throw new TingiApiError('BAD_REQUEST', msg);
    }

    const totalPdfPages = parsed.data.files
      .filter((f) => f.mime_type === 'application/pdf')
      .reduce((acc, f) => acc + f.page_count, 0);
    if (totalPdfPages > 15) {
      throw new TingiApiError('BATCH_LIMIT_EXCEEDED', 'Maximum 15 PDF pages allowed per run.');
    }

    for (const f of parsed.data.files) {
      const lowerName = f.filename.toLowerCase().trim();
      if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) {
        throw new TingiApiError(
          'INVALID_FILE_TYPE',
          'iPhone HEIC photo detected — please convert to JPG or set Camera format to Most Compatible.',
        );
      }
      if (lowerName.endsWith('.svg') || lowerName.endsWith('.svgz')) {
        throw new TingiApiError('INVALID_FILE_TYPE', 'SVG files are not permitted for document uploads.');
      }
      if (!ALLOWED_MIME_TYPES.has(f.mime_type as never)) {
        throw new TingiApiError('INVALID_FILE_TYPE', `Unsupported file type: ${f.mime_type}`);
      }
    }

    const ws = await ensureWorkspaceOwned(user.id, parsed.data.workspace_id, parsed.data.agent_code);

    const uploads = [];
    for (const f of parsed.data.files) {
      const artifactId = crypto.randomUUID();
      const safeExt = f.filename.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'bin';
      const storagePath = `${user.id}/${ws.id}/${artifactId}.${safeExt}`;

      await registerArtifactUpload({
        id: artifactId,
        userId: user.id,
        workspaceId: ws.id,
        storagePath,
        originalFilename: f.filename,
        mimeType: f.mime_type,
        byteSize: f.byte_size,
        pageCount: f.page_count,
        sha256Hash: f.sha256,
      });

      if (isSandboxMode()) {
        uploads.push({
          artifact_id: artifactId,
          storage_path: storagePath,
          signed_upload_url: `/api/uploads/local/${artifactId}`,
          token: 'sandbox-local',
        });
      } else {
        const signed = await createSignedUploadUrlForPath(storagePath);
        uploads.push({
          artifact_id: artifactId,
          storage_path: storagePath,
          signed_upload_url: signed.signedUrl,
          token: signed.token,
        });
      }
    }

    return NextResponse.json({ workspace_id: ws.id, uploads });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
