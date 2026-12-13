'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { notFound, useParams, useRouter, useSearchParams } from 'next/navigation';
import { FolderPlus, Loader2, Play } from 'lucide-react';
import { SessionGuard } from '@/components/auth/session-guard';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PalodPageLoader } from '@/components/ui/page-loader';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { BatchDropzone, type QueuedFileItem } from '@/components/action-cards/batch-dropzone';
import {
  BankTransactionsEditableTable,
  DtrEditableTable,
  ReceiptsEditableTable,
  SocmedEditableTable,
  ZeroCreditExportBar,
  type DtrRowView,
  type ReceiptRowView,
  type SocmedRowView,
} from '@/components/action-cards/editable-data-table';
import { DeliverablesView } from '@/components/bookkeeping/deliverables-view';
import {
  DocumentChecklist,
  type BookkeepingQueuedItem,
  type OpeningBalancesFormState,
} from '@/components/bookkeeping/document-checklist';
import { BirShieldPanel } from '@/components/desks/bir-shield-panel';
import { LegalShieldDesk } from '@/components/desks/legal-shield-desk';
import { PayrollProDesk } from '@/components/desks/payroll-pro-desk';
import { PresyoBentaDesk } from '@/components/desks/presyo-benta-desk';
import { SachetHeaderBar, type ClientAgentCode, type ClientWalletState } from '@/components/wallet/sachet-header-bar';
import { TopUpModal } from '@/components/wallet/top-up-modal';
import type { BirShieldComputedItem, BirShieldDeliverables } from '@/lib/engines/bir-shield';
import type {
  BookkeepingDeliverables,
  BookkeepingEntryRecord,
  BookkeepingRunRecord,
  DocumentCategoryCode,
  OpeningBalancesInput,
} from '@/lib/engines/bookkeeping-types';
import { centavosToPesosNumber, formatPhp, pesosToCentavos } from '@/lib/engines/centavos';
import type { LegalShieldComputedItem, LegalShieldDeliverables } from '@/lib/engines/legal-shield';
import type { PayrollProSummary } from '@/lib/engines/ph-payroll';
import type { PresyoComputedBomItem, PresyoDeliverables } from '@/lib/engines/presyo-costing';
import type { PnlSummary, TaxRegime } from '@/lib/engines/vat-pnl';
import { toManilaDateString } from '@/lib/time';

interface ClientFolderOption {
  id: string;
  business_name: string;
  tin: string | null;
  tax_regime: TaxRegime;
  ytd_gross_sales_centavos: number;
  cash_on_hand_centavos: number;
  bank_balance_centavos: number;
  ewallet_balance_centavos: number;
  ar_balance_centavos: number;
  ap_balance_centavos: number;
}

interface WorkspaceApiResponse {
  workspace: {
    id: string;
    agent_code: ClientAgentCode;
    client_profile_id?: string | null;
    title: string;
    metadata: {
      pnl_summary?: PnlSummary;
      pnl_insights?: { executive_summary: string; top_expense_drivers: string[]; anomaly_alerts: string[]; tax_regime_tip: string };
      bookkeeping_deliverables?: BookkeepingDeliverables;
      checked_categories?: DocumentCategoryCode[];
      watermark_locked?: boolean;
      watermark_unlock_credits?: number;
      ra10173_deletion_certificate?: {
        certificate_code: string;
        purged_at_manila: string;
        purged_files_count: number;
      };
      bir_shield_deliverables?: BirShieldDeliverables;
      payroll_pro_summary?: PayrollProSummary;
      legal_shield_deliverables?: LegalShieldDeliverables;
      presyo_deliverables?: PresyoDeliverables;
      zero_tin_mode?: boolean;
    };
  };
  receipt_rows: ReceiptRowView[];
  bank_transactions: Array<{
    id: string;
    transaction_date: string;
    description: string;
    debit_centavos: number;
    credit_centavos: number;
    match_status: string;
  }>;
  socmed_outputs: SocmedRowView[];
  dtr_rows: DtrRowView[];
  payroll_runs: Array<{ id: string; cutoff_label: string; total_gross_centavos: number; total_net_centavos: number; payslips_generated_at: string | null }>;
  payroll_run_items: Array<{ id: string; employee_name: string; gross_pay_centavos: number; net_pay_centavos: number; taglish_summary: string }>;
  bookkeeping_entries?: BookkeepingEntryRecord[];
  bookkeeping_runs?: BookkeepingRunRecord[];
  bir_shield_items?: BirShieldComputedItem[];
  legal_shield_items?: LegalShieldComputedItem[];
  presyo_bom_items?: PresyoComputedBomItem[];
}

const DESK_HEADINGS: Record<ClientAgentCode, string> = {
  accountant: 'Resibo & BIR Shield',
  socmed: 'Presyo & Benta',
  payroll: 'Sweldo & DOLE Pro',
  legal: 'Singil & Kontrata',
};

function AgentWorkspaceInner() {
  const params = useParams<{ agent: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const agentCode = (['accountant', 'socmed', 'payroll', 'legal'].includes(params.agent) ? params.agent : 'accountant') as ClientAgentCode;

  const [wallet, setWallet] = useState<ClientWalletState | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(searchParams.get('ws') || undefined);
  const [wsDetail, setWsDetail] = useState<WorkspaceApiResponse | null>(null);
  const [activeTab, setActiveTab] = useState<string>('card1');

  const [queuedFiles, setQueuedFiles] = useState<QueuedFileItem[]>([]);
  const [running, setRunning] = useState(false);
  const [progressStep, setProgressStep] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpReason, setTopUpReason] = useState<string | null>(null);
  const [topUpInitialPromo, setTopUpInitialPromo] = useState<string | null>(null);

  const [productName, setProductName] = useState('Artisanal Cold Brew Coffee');
  const [pricePhp, setPricePhp] = useState('149');
  const [promoNote, setPromoNote] = useState('Payday Sale Buy 2 Get 1 Free');
  const [promoMechanic, setPromoMechanic] = useState('Payday Flash Sale 15% OFF');
  const [calendarGoal, setCalendarGoal] = useState('Boost Akinse/Katapusan Shopee & TikTok orders');
  const [dailyRatePhp, setDailyRatePhp] = useState('645');
  const [isMwe, setIsMwe] = useState(true);
  const [valePhp, setValePhp] = useState('0');

  const [checkedCategories, setCheckedCategories] = useState<DocumentCategoryCode[]>([]);
  const [bookkeepingItems, setBookkeepingItems] = useState<BookkeepingQueuedItem[]>([]);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [openingBalances, setOpeningBalances] = useState<OpeningBalancesFormState>({
    cash_on_hand: '',
    bank_balance: '',
    ewallet_balance: '',
    ar_balance: '',
    ap_balance: '',
  });
  const [carriedForwardHints, setCarriedForwardHints] = useState<OpeningBalancesFormState | undefined>(
    undefined,
  );
  const [primaryHints, setPrimaryHints] = useState<OpeningBalancesFormState | undefined>(undefined);
  const [clientProfiles, setClientProfiles] = useState<ClientFolderOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [clientDialogOpen, setClientDialogOpen] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientTin, setNewClientTin] = useState('');
  const [newClientRegime, setNewClientRegime] = useState<TaxRegime>('NON_VAT_8');
  const [creatingClient, setCreatingClient] = useState(false);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchNames, setBatchNames] = useState<[string, string, string]>([
    'Client Alpha Trading',
    'Client Beta Store',
    'Client Gamma Services',
  ]);
  const [creatingBatch, setCreatingBatch] = useState(false);
  const [unlockingKaliwaan, setUnlockingKaliwaan] = useState(false);
  const [purgingArtifacts, setPurgingArtifacts] = useState(false);

  function toHintsFromBalances(src: {
    cash_on_hand_centavos?: number;
    bank_balance_centavos?: number;
    ewallet_balance_centavos?: number;
    ar_balance_centavos?: number;
    ap_balance_centavos?: number;
  }): OpeningBalancesFormState {
    return {
      cash_on_hand: centavosToPesosNumber(src.cash_on_hand_centavos ?? 0).toFixed(2),
      bank_balance: centavosToPesosNumber(src.bank_balance_centavos ?? 0).toFixed(2),
      ewallet_balance: centavosToPesosNumber(src.ewallet_balance_centavos ?? 0).toFixed(2),
      ar_balance: centavosToPesosNumber(src.ar_balance_centavos ?? 0).toFixed(2),
      ap_balance: centavosToPesosNumber(src.ap_balance_centavos ?? 0).toFixed(2),
    };
  }

  const loadWalletAndWorkspace = useCallback(async (wsIdOverride?: string, clientOverride?: string) => {
    const wRes = await fetch('/api/wallet');
    if (wRes.status === 401) {
      router.replace('/login');
      return;
    }
    if (wRes.ok) setWallet((await wRes.json()) as ClientWalletState);

    let loadedClients: ClientFolderOption[] = clientProfiles;
    let loadedPrimaryHints = primaryHints;

    if (agentCode === 'accountant') {
      const [profRes, clientsRes] = await Promise.all([
        fetch('/api/profile'),
        fetch('/api/clients'),
      ]);
      if (profRes.ok) {
        const profJson = (await profRes.json()) as {
          profile?: {
            cash_on_hand_centavos?: number;
            bank_balance_centavos?: number;
            ewallet_balance_centavos?: number;
            ar_balance_centavos?: number;
            ap_balance_centavos?: number;
          } | null;
        };
        if (profJson.profile) {
          loadedPrimaryHints = toHintsFromBalances(profJson.profile);
          setPrimaryHints(loadedPrimaryHints);
        }
      }
      if (clientsRes.ok) {
        const clientsJson = (await clientsRes.json()) as { clients?: ClientFolderOption[] };
        loadedClients = clientsJson.clients ?? [];
        setClientProfiles(loadedClients);
      }
    }

    const activeClient = clientOverride !== undefined ? clientOverride : selectedClientId;
    if (agentCode === 'accountant') {
      const matchedClient = activeClient ? loadedClients.find((c) => c.id === activeClient) : undefined;
      if (matchedClient) {
        setCarriedForwardHints(toHintsFromBalances(matchedClient));
      } else if (loadedPrimaryHints) {
        setCarriedForwardHints(loadedPrimaryHints);
      }
    }

    const targetWs =
      wsIdOverride ?? (clientOverride === undefined ? searchParams.get('ws') ?? undefined : undefined);
    if (targetWs) {
      setWorkspaceId(targetWs);
      const wsRes = await fetch(`/api/workspaces/${targetWs}`);
      if (wsRes.ok) {
        const wsJson = (await wsRes.json()) as WorkspaceApiResponse;
        setWsDetail(wsJson);
        if (agentCode === 'accountant' && clientOverride === undefined) {
          const wsClientId = wsJson.workspace.client_profile_id ?? '';
          setSelectedClientId(wsClientId);
          const matchedClient = wsClientId ? loadedClients.find((c) => c.id === wsClientId) : undefined;
          if (matchedClient) {
            setCarriedForwardHints(toHintsFromBalances(matchedClient));
          } else if (loadedPrimaryHints) {
            setCarriedForwardHints(loadedPrimaryHints);
          }
        }
      }
    } else {
      const clientQuery =
        agentCode === 'accountant' ? `&client_profile_id=${activeClient || '__primary__'}` : '';
      const listRes = await fetch(`/api/workspaces?agent=${agentCode}${clientQuery}`);
      if (listRes.ok) {
        const listJson = (await listRes.json()) as { workspaces: Array<{ id: string }> };
        const latest = listJson.workspaces[0]?.id;
        if (latest) {
          setWorkspaceId(latest);
          const wsRes = await fetch(`/api/workspaces/${latest}`);
          if (wsRes.ok) setWsDetail((await wsRes.json()) as WorkspaceApiResponse);
        } else {
          setWorkspaceId(undefined);
          setWsDetail(null);
        }
      }
    }
  }, [agentCode, clientProfiles, primaryHints, router, searchParams, selectedClientId]);

  useEffect(() => {
    void loadWalletAndWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentCode]);

  async function uploadQueuedFiles(filesOverride?: QueuedFileItem[]): Promise<{ wsId: string; artifactIds: string[] }> {
    const targetFiles = filesOverride ?? queuedFiles;
    setProgressStep('Uploading...');
    setProgressPct(25);
    const signRes = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: workspaceId,
        agent_code: agentCode,
        files: targetFiles.map((q) => ({
          filename: q.filename,
          mime_type: q.mimeType,
          byte_size: q.byteSize,
          page_count: q.pageCount,
          sha256: q.sha256,
        })),
      }),
    });
    const signJson = (await signRes.json()) as {
      workspace_id?: string;
      uploads?: Array<{ artifact_id: string; signed_upload_url: string }>;
      error?: { code?: string; message?: string };
    };
    if (!signRes.ok || !signJson.uploads || !signJson.workspace_id) {
      throw new Error(signJson.error?.message || 'Failed to prepare file uploads');
    }

    for (let i = 0; i < targetFiles.length; i++) {
      const target = signJson.uploads[i];
      const putRes = await fetch(target.signed_upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': targetFiles[i].mimeType },
        body: targetFiles[i].file,
      });
      if (!putRes.ok) throw new Error(`Upload failed for ${targetFiles[i].filename}`);
    }

    setWorkspaceId(signJson.workspace_id);
    return {
      wsId: signJson.workspace_id,
      artifactIds: signJson.uploads.map((u) => u.artifact_id),
    };
  }

  async function executeActionCard(
    cardSlug: string,
    requiresFiles: boolean,
    buildBody: (wsId: string | undefined, artifactIds: string[]) => Record<string, unknown>,
    filesOverride?: QueuedFileItem[],
  ) {
    const activeFiles = filesOverride ?? queuedFiles;
    setRunning(true);
    setErrorBanner(null);
    setStatusMessage(null);
    setProgressPct(10);
    setProgressStep('Preparing request...');

    try {
      let wsId = workspaceId;
      let artifactIds: string[] = [];
      if (requiresFiles) {
        if (activeFiles.length === 0) throw new Error('Please upload at least 1 file first.');
        const uploaded = await uploadQueuedFiles(activeFiles);
        wsId = uploaded.wsId;
        artifactIds = uploaded.artifactIds;
        if (!filesOverride) setQueuedFiles([]);
      }

      setProgressStep('Processing...');
      setProgressPct(65);

      const res = await fetch(`/api/agents/${agentCode}/${cardSlug}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(buildBody(wsId, artifactIds)),
      });

      const data = (await res.json()) as {
        workspace_id?: string;
        credits_committed?: number;
        credits_refunded?: number;
        status?: string;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        if (
          res.status === 402 ||
          res.status === 403 ||
          data.error?.code === 'INSUFFICIENT_CREDITS' ||
          data.error?.code === 'PROMO_EXPIRED'
        ) {
          setTopUpReason(data.error?.message || 'Active sachet credits required to run this AI card.');
          setTopUpInitialPromo(null);
          setTopUpOpen(true);
        }
        setErrorBanner(data.error?.message || 'Action card execution paused.');
        return;
      }

      setProgressPct(100);
      const nextWsId = data.workspace_id || wsId;
      if (nextWsId) {
        setWorkspaceId(nextWsId);
        router.replace(`/agents/${agentCode}?ws=${nextWsId}`);
        await loadWalletAndWorkspace(nextWsId);
      }
      setStatusMessage(
        data.credits_refunded && data.credits_refunded > 0
          ? `Partial · ${data.credits_committed} cr used, ${data.credits_refunded} cr refunded`
          : `Done · ${data.credits_committed ?? 0} credits committed`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Action card failed.');
    } finally {
      setRunning(false);
      setProgressStep(null);
      setProgressPct(0);
    }
  }

  async function prepareBookkeepingSubmission(): Promise<{
    wsId: string;
    mappedItems: Array<{ artifact_id: string; category: DocumentCategoryCode }>;
    effectiveChecked: DocumentCategoryCode[];
    obPayload: OpeningBalancesInput;
    hasOpeningOverride: boolean;
  }> {
    if (bookkeepingItems.length === 0) {
      throw new Error('Please check a category and upload at least 1 document first.');
    }

    setProgressStep('Uploading documents...');
    setProgressPct(25);
    const activeWorkspaceMatchesFolder =
      workspaceId && (!wsDetail || (wsDetail.workspace.client_profile_id ?? '') === selectedClientId);
    const signRes = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: activeWorkspaceMatchesFolder ? workspaceId : undefined,
        agent_code: 'accountant',
        files: bookkeepingItems.map((q) => ({
          filename: q.filename,
          mime_type: q.mimeType,
          byte_size: q.byteSize,
          page_count: q.pageCount,
          sha256: q.sha256,
        })),
      }),
    });
    const signJson = (await signRes.json()) as {
      workspace_id?: string;
      uploads?: Array<{ artifact_id: string; signed_upload_url: string }>;
      error?: { code?: string; message?: string };
    };
    if (!signRes.ok || !signJson.uploads || !signJson.workspace_id) {
      throw new Error(signJson.error?.message || 'Failed to prepare document uploads.');
    }

    for (let i = 0; i < bookkeepingItems.length; i++) {
      const target = signJson.uploads[i];
      const putRes = await fetch(target.signed_upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': bookkeepingItems[i].mimeType },
        body: bookkeepingItems[i].file,
      });
      if (!putRes.ok) {
        throw new Error(`Upload failed for ${bookkeepingItems[i].filename}`);
      }
    }

    const wsId = signJson.workspace_id;
    setWorkspaceId(wsId);

    const mappedItems = signJson.uploads.map((u, idx) => ({
      artifact_id: u.artifact_id,
      category: bookkeepingItems[idx].category,
    }));
    const effectiveChecked = Array.from(
      new Set([...checkedCategories, ...bookkeepingItems.map((i) => i.category)]),
    );

    const obPayload: OpeningBalancesInput = {};
    let hasOpeningOverride = false;
    if (openingBalances.cash_on_hand.trim() !== '') {
      obPayload.cash_on_hand_centavos = pesosToCentavos(openingBalances.cash_on_hand);
      hasOpeningOverride = true;
    }
    if (openingBalances.bank_balance.trim() !== '') {
      obPayload.bank_balance_centavos = pesosToCentavos(openingBalances.bank_balance);
      hasOpeningOverride = true;
    }
    if (openingBalances.ewallet_balance.trim() !== '') {
      obPayload.ewallet_balance_centavos = pesosToCentavos(openingBalances.ewallet_balance);
      hasOpeningOverride = true;
    }
    if (openingBalances.ar_balance.trim() !== '') {
      obPayload.ar_balance_centavos = pesosToCentavos(openingBalances.ar_balance);
      hasOpeningOverride = true;
    }
    if (openingBalances.ap_balance.trim() !== '') {
      obPayload.ap_balance_centavos = pesosToCentavos(openingBalances.ap_balance);
      hasOpeningOverride = true;
    }

    return { wsId, mappedItems, effectiveChecked, obPayload, hasOpeningOverride };
  }

  async function executeBookkeepingRun() {
    setRunning(true);
    setErrorBanner(null);
    setStatusMessage(null);
    setProgressPct(10);
    setProgressStep('Preparing documents...');

    try {
      const { wsId, mappedItems, effectiveChecked, obPayload, hasOpeningOverride } =
        await prepareBookkeepingSubmission();

      setProgressStep('Processing double-entry books...');
      setProgressPct(65);

      const res = await fetch('/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workspace_id: wsId,
          client_profile_id: selectedClientId || null,
          ...(periodStart ? { period_start: periodStart } : {}),
          ...(periodEnd ? { period_end: periodEnd } : {}),
          checked_categories: effectiveChecked,
          ...(hasOpeningOverride ? { opening_balances: obPayload } : {}),
          items: mappedItems,
        }),
      });

      const data = (await res.json()) as {
        workspace_id?: string;
        credits_committed?: number;
        credits_refunded?: number;
        status?: string;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        if (
          res.status === 402 ||
          res.status === 403 ||
          data.error?.code === 'INSUFFICIENT_CREDITS' ||
          data.error?.code === 'PROMO_EXPIRED'
        ) {
          setTopUpReason(data.error?.message || 'Active sachet credits required to run bookkeeping.');
          setTopUpInitialPromo(null);
          setTopUpOpen(true);
        }
        setErrorBanner(data.error?.message || 'Bookkeeping run paused.');
        return;
      }

      setBookkeepingItems([]);
      setProgressPct(100);
      const nextWsId = data.workspace_id || wsId;
      setWorkspaceId(nextWsId);
      router.replace(`/agents/accountant?ws=${nextWsId}`);
      await loadWalletAndWorkspace(nextWsId, selectedClientId);

      setStatusMessage(
        data.credits_refunded && data.credits_refunded > 0
          ? `Partial · ${data.credits_committed ?? 0} cr used, ${data.credits_refunded} cr refunded`
          : `Done · ${data.credits_committed ?? 0} credits committed`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Bookkeeping run failed.');
    } finally {
      setRunning(false);
      setProgressStep(null);
      setProgressPct(0);
    }
  }

  async function executeKaliwaanPreview() {
    setRunning(true);
    setErrorBanner(null);
    setStatusMessage(null);
    setProgressPct(10);
    setProgressStep('Preparing 0-Credit Kaliwaan Preview...');

    try {
      const { wsId, mappedItems, effectiveChecked } = await prepareBookkeepingSubmission();

      setProgressStep('Running deterministic CSV reconciliation (0 credits)...');
      setProgressPct(70);

      const res = await fetch('/api/agents/accountant/preview-kaliwaan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: wsId,
          client_profile_id: selectedClientId || null,
          ...(periodStart ? { period_start: periodStart } : {}),
          ...(periodEnd ? { period_end: periodEnd } : {}),
          checked_categories: effectiveChecked,
          items: mappedItems,
        }),
      });

      const data = (await res.json()) as {
        workspace_id?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setErrorBanner(data.error?.message || 'Kaliwaan preview could not run.');
        return;
      }

      setBookkeepingItems([]);
      setProgressPct(100);
      const nextWsId = data.workspace_id || wsId;
      setWorkspaceId(nextWsId);
      router.replace(`/agents/accountant?ws=${nextWsId}`);
      await loadWalletAndWorkspace(nextWsId, selectedClientId);
      setStatusMessage('Watermarked Kaliwaan preview ready · 0 credits used');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Kaliwaan preview failed.');
    } finally {
      setRunning(false);
      setProgressStep(null);
      setProgressPct(0);
    }
  }

  async function handleUnlockKaliwaan() {
    if (!wsDetail) return;
    setUnlockingKaliwaan(true);
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/workspaces/${wsDetail.workspace.id}/unlock`, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      });
      const data = (await res.json()) as {
        credits_committed?: number;
        error?: { code?: string; message?: string };
      };
      if (!res.ok) {
        if (
          res.status === 402 ||
          res.status === 403 ||
          data.error?.code === 'INSUFFICIENT_CREDITS' ||
          data.error?.code === 'PROMO_EXPIRED'
        ) {
          setTopUpReason(data.error?.message || 'Active sachet credits required to unlock full ledger.');
          setTopUpInitialPromo(null);
          setTopUpOpen(true);
        }
        setErrorBanner(data.error?.message || 'Unable to unlock ledger.');
        return;
      }
      await loadWalletAndWorkspace(wsDetail.workspace.id, selectedClientId);
      setStatusMessage(`Done · ${data.credits_committed ?? 0} credits committed — ledger unlocked`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unlock failed.');
    } finally {
      setUnlockingKaliwaan(false);
    }
  }

  async function handlePurgeArtifacts() {
    if (!wsDetail) return;
    setPurgingArtifacts(true);
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/workspaces/${wsDetail.workspace.id}/artifacts`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        certificate?: { certificate_code: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setErrorBanner(data.error?.message || 'Unable to purge raw files.');
        return;
      }
      await loadWalletAndWorkspace(wsDetail.workspace.id, selectedClientId);
      setStatusMessage(
        `RA 10173 raw files purged · ${data.certificate?.certificate_code ?? 'Verified'}`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'RA 10173 purge failed.');
    } finally {
      setPurgingArtifacts(false);
    }
  }

  async function handleSelectClientFolder(value: string) {
    const nextId = value === '__primary__' ? '' : value;
    setSelectedClientId(nextId);
    setWorkspaceId(undefined);
    setWsDetail(null);
    router.replace('/agents/accountant');
    await loadWalletAndWorkspace(undefined, nextId);
  }

  async function handleCreateClientFolder() {
    if (!newClientName.trim()) {
      setErrorBanner('Client business name is required.');
      return;
    }
    setCreatingClient(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_name: newClientName.trim(),
          ...(newClientTin.trim() ? { tin: newClientTin.trim() } : {}),
          tax_regime: newClientRegime,
        }),
      });
      const data = (await res.json()) as {
        client?: ClientFolderOption;
        error?: { message?: string };
      };
      if (!res.ok || !data.client) {
        setErrorBanner(data.error?.message || 'Unable to create client folder.');
        return;
      }
      setClientProfiles((prev) => [...prev, data.client!]);
      setSelectedClientId(data.client.id);
      setWorkspaceId(undefined);
      setWsDetail(null);
      setClientDialogOpen(false);
      setNewClientName('');
      setNewClientTin('');
      setNewClientRegime('NON_VAT_8');
      setCarriedForwardHints(toHintsFromBalances(data.client));
      router.replace('/agents/accountant');
      setStatusMessage(`Client folder created · ${data.client.business_name}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create client folder.');
    } finally {
      setCreatingClient(false);
    }
  }

  async function handleCreateBatch3Clients() {
    const clean = batchNames.map((n) => n.trim()).filter((n) => n.length > 0);
    if (clean.length === 0) {
      setErrorBanner('Enter at least 1 client folder name.');
      return;
    }
    setCreatingBatch(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clients: clean.map((business_name) => ({
            business_name,
            tax_regime: 'NON_VAT_8',
          })),
        }),
      });
      const data = (await res.json()) as {
        clients?: ClientFolderOption[];
        error?: { message?: string };
      };
      if (!res.ok || !data.clients?.length) {
        setErrorBanner(data.error?.message || 'Unable to create client folders.');
        return;
      }
      setClientProfiles((prev) => [...prev, ...data.clients!]);
      setSelectedClientId(data.clients[0].id);
      setWorkspaceId(undefined);
      setWsDetail(null);
      setBatchDialogOpen(false);
      setCarriedForwardHints(toHintsFromBalances(data.clients[0]));
      router.replace('/agents/accountant');
      setStatusMessage(`Created ${data.clients.length} client folders under shared wallet`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create 3 client folders.');
    } finally {
      setCreatingBatch(false);
    }
  }

  async function handleBookkeepingEntryPatched(resJson?: Record<string, unknown>) {
    if (!wsDetail) return;
    const nextDeliverables = resJson?.deliverables as BookkeepingDeliverables | undefined;
    const updatedRow = resJson?.row as BookkeepingEntryRecord | undefined;
    if (nextDeliverables) {
      setWsDetail((prev) => {
        if (!prev) return prev;
        const nextEntries =
          updatedRow && updatedRow.id
            ? (prev.bookkeeping_entries ?? []).map((e) => (e.id === updatedRow.id ? updatedRow : e))
            : (prev.bookkeeping_entries ?? []);
        const nextRuns =
          (prev.bookkeeping_runs ?? []).length > 0
            ? prev.bookkeeping_runs!.map((run, idx) =>
                idx === 0 ? { ...run, deliverables: nextDeliverables } : run,
              )
            : prev.bookkeeping_runs;
        return {
          ...prev,
          workspace: {
            ...prev.workspace,
            metadata: {
              ...prev.workspace.metadata,
              bookkeeping_deliverables: nextDeliverables,
            },
          },
          bookkeeping_entries: nextEntries,
          bookkeeping_runs: nextRuns,
        };
      });
    } else {
      await loadWalletAndWorkspace(wsDetail.workspace.id);
    }
  }

  const available = wallet?.balances?.[agentCode] ?? 0;
  const unresolvedDtrs = (wsDetail?.dtr_rows ?? []).filter((d) => d.needs_review);
  const latestRun = wsDetail?.payroll_runs?.[0];
  const latestDeliverables =
    wsDetail?.bookkeeping_runs?.[0]?.deliverables ??
    wsDetail?.workspace.metadata.bookkeeping_deliverables ??
    null;
  const socmedCardFilter =
    activeTab === 'card1' ? 'product-7day-posts' : activeTab === 'card2' ? 'promo-ad-hooks' : 'campaign-30day-calendar';
  const filteredSocmedRows = (wsDetail?.socmed_outputs ?? []).filter((s) => s.card_type === socmedCardFilter);
  const socmedRowsToShow =
    filteredSocmedRows.length > 0 ? filteredSocmedRows : (wsDetail?.socmed_outputs ?? []);

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <SessionGuard requireAuth />
      <SachetHeaderBar
        activeAgent={agentCode}
        wallet={wallet}
        onWalletUpdate={setWallet}
        onOpenTopUp={(_agent, promo) => {
          setTopUpReason(null);
          setTopUpInitialPromo(promo ?? null);
          setTopUpOpen(true);
        }}
      />

      <main className="animate-fade-up mx-auto max-w-5xl px-3 py-5 sm:px-6 space-y-4 pb-16">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F1D30]">
          {DESK_HEADINGS[agentCode]}
        </h1>

        {errorBanner && (
          <Alert variant="destructive" data-testid="agent-error-banner">
            <AlertDescription>{errorBanner}</AlertDescription>
          </Alert>
        )}

        {statusMessage && (
          <Alert variant="success" data-testid="agent-success-banner">
            <AlertDescription className="font-medium">{statusMessage}</AlertDescription>
          </Alert>
        )}

        {progressStep && (
          <div className="space-y-2 border-y border-[#D5DFEC] py-3">
            <div className="flex items-center justify-between text-xs font-semibold text-[#1D3557]">
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {progressStep}
              </span>
              <span className="tabular-nums">{progressPct}%</span>
            </div>
            <Progress value={progressPct} />
          </div>
        )}

        {agentCode === 'accountant' ? (
          <>
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#D5DFEC] bg-white px-3 py-2"
              data-testid="client-folder-bar"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <Label className="text-xs font-semibold text-[#1D3557] shrink-0">
                  Client TIN Folder
                </Label>
                <Select
                  value={selectedClientId || '__primary__'}
                  onValueChange={(v) => void handleSelectClientFolder(v)}
                >
                  <SelectTrigger
                    className="h-8 w-full sm:w-64 text-xs"
                    data-testid="client-folder-select"
                  >
                    <SelectValue placeholder="Primary Business TIN" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__primary__">Primary Business TIN</SelectItem>
                    {clientProfiles.map((client) => (
                      <SelectItem key={client.id} value={client.id}>
                        {client.business_name}
                        {client.tin ? ` · ${client.tin}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="new-client-folder-btn"
                  onClick={() => setClientDialogOpen(true)}
                >
                  <FolderPlus className="h-3.5 w-3.5" /> Add Client TIN
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="batch-3-clients-btn"
                  onClick={() => setBatchDialogOpen(true)}
                >
                  Setup 3 Folders
                </Button>
              </div>
            </div>

            <Dialog open={batchDialogOpen} onOpenChange={setBatchDialogOpen}>
              <DialogContent data-testid="batch-3-clients-dialog">
                <DialogHeader>
                  <DialogTitle>Setup 3 Client Folders (Shared Wallet)</DialogTitle>
                </DialogHeader>
                <div className="space-y-3 pt-1">
                  <p className="text-xs text-[#52627A]">
                    Pre-create 3 segregated Client TIN Folders in 1 tap under your shared wallet.
                  </p>
                  {batchNames.map((name, idx) => (
                    <div key={idx} className="space-y-1">
                      <Label htmlFor={`batch-client-name-${idx}`}>Client #{idx + 1} Name</Label>
                      <Input
                        id={`batch-client-name-${idx}`}
                        data-testid={`batch-client-name-${idx}`}
                        value={name}
                        onChange={(e) => {
                          const next: [string, string, string] = [...batchNames];
                          next[idx] = e.target.value;
                          setBatchNames(next);
                        }}
                      />
                    </div>
                  ))}
                  <Button
                    type="button"
                    className="w-full"
                    disabled={creatingBatch}
                    data-testid="save-batch-3-clients-btn"
                    onClick={() => void handleCreateBatch3Clients()}
                  >
                    {creatingBatch ? 'Creating 3 Folders...' : 'Create 3 Folders'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            <Dialog open={clientDialogOpen} onOpenChange={setClientDialogOpen}>
              <DialogContent data-testid="new-client-dialog">
                <DialogHeader>
                  <DialogTitle>New Client TIN Folder</DialogTitle>
                </DialogHeader>
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <Label htmlFor="client-name-input">Business / Taxpayer Name</Label>
                    <Input
                      id="client-name-input"
                      data-testid="client-name-input"
                      placeholder="e.g. Tindahan ni Aling Nena"
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="client-tin-input">TIN (optional)</Label>
                    <Input
                      id="client-tin-input"
                      data-testid="client-tin-input"
                      placeholder="123-456-789-000"
                      value={newClientTin}
                      onChange={(e) => setNewClientTin(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>BIR Tax Regime</Label>
                    <Select
                      value={newClientRegime}
                      onValueChange={(v) => setNewClientRegime(v as TaxRegime)}
                    >
                      <SelectTrigger data-testid="client-regime-select">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NON_VAT_8">8% Flat Non-VAT</SelectItem>
                        <SelectItem value="VAT_12">12% VAT Registered</SelectItem>
                        <SelectItem value="NON_VAT_PERCENTAGE">3% Percentage Tax</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    className="w-full"
                    disabled={creatingClient}
                    data-testid="save-client-folder-btn"
                    onClick={() => void handleCreateClientFolder()}
                  >
                    {creatingClient ? 'Creating Folder...' : 'Create Client Folder'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            <DocumentChecklist
              checkedCategories={checkedCategories}
              onCheckedCategoriesChange={setCheckedCategories}
              queuedItems={bookkeepingItems}
              onQueuedItemsChange={setBookkeepingItems}
              periodStart={periodStart}
              onPeriodStartChange={setPeriodStart}
              periodEnd={periodEnd}
              onPeriodEndChange={setPeriodEnd}
              openingBalances={openingBalances}
              onOpeningBalancesChange={setOpeningBalances}
              carriedForwardHints={carriedForwardHints}
              availableCredits={available}
              running={running}
              onRun={() => void executeBookkeepingRun()}
              onPreviewKaliwaan={() => void executeKaliwaanPreview()}
            />

            {wsDetail && latestDeliverables && (
              <DeliverablesView
                workspaceId={wsDetail.workspace.id}
                deliverables={latestDeliverables}
                entries={wsDetail.bookkeeping_entries ?? []}
                bankTransactions={wsDetail.bank_transactions}
                watermarkLocked={Boolean(wsDetail.workspace.metadata.watermark_locked)}
                watermarkUnlockCredits={wsDetail.workspace.metadata.watermark_unlock_credits ?? 1}
                unlocking={unlockingKaliwaan}
                purging={purgingArtifacts}
                ra10173Certificate={wsDetail.workspace.metadata.ra10173_deletion_certificate ?? null}
                onUnlockKaliwaan={handleUnlockKaliwaan}
                onPurgeArtifacts={handlePurgeArtifacts}
                onSelectBundle={(promoCode) => {
                  setTopUpReason(null);
                  setTopUpInitialPromo(promoCode);
                  setTopUpOpen(true);
                }}
                onPatched={handleBookkeepingEntryPatched}
              />
            )}

            {wsDetail && !latestDeliverables && wsDetail.receipt_rows.length > 0 && (
              <ReceiptsEditableTable
                workspaceId={wsDetail.workspace.id}
                rows={wsDetail.receipt_rows}
                onReload={() => void loadWalletAndWorkspace(wsDetail.workspace.id)}
              />
            )}

            {wsDetail && !latestDeliverables && wsDetail.bank_transactions.length > 0 && (
              <BankTransactionsEditableTable
                workspaceId={wsDetail.workspace.id}
                rows={wsDetail.bank_transactions}
                onReload={() => void loadWalletAndWorkspace(wsDetail.workspace.id)}
              />
            )}

            <BirShieldPanel
              workspaceId={wsDetail?.workspace.id ?? workspaceId}
              availableCredits={available}
              running={running}
              items={wsDetail?.bir_shield_items ?? []}
              deliverables={wsDetail?.workspace.metadata.bir_shield_deliverables ?? null}
              onExecuteCard={(cardSlug, uploadList, buildBody) =>
                executeActionCard(cardSlug, uploadList.length > 0, buildBody, uploadList)
              }
              onPatched={() => {
                if (wsDetail?.workspace.id) {
                  void loadWalletAndWorkspace(wsDetail.workspace.id);
                }
              }}
            />
          </>
        ) : agentCode === 'legal' ? (
          <LegalShieldDesk
            workspaceId={wsDetail?.workspace.id ?? workspaceId}
            availableCredits={available}
            running={running}
            items={wsDetail?.legal_shield_items ?? []}
            deliverables={wsDetail?.workspace.metadata.legal_shield_deliverables ?? null}
            initialZeroTin={Boolean(wsDetail?.workspace.metadata.zero_tin_mode)}
            onExecuteCard={(cardSlug, uploadList, buildBody) =>
              executeActionCard(cardSlug, uploadList.length > 0, buildBody, uploadList)
            }
            onPatched={() => {
              if (wsDetail?.workspace.id) {
                void loadWalletAndWorkspace(wsDetail.workspace.id);
              }
            }}
          />
        ) : (
          <div className="space-y-4">
            {agentCode === 'socmed' && (
              <PresyoBentaDesk
                workspaceId={wsDetail?.workspace.id ?? workspaceId}
                availableCredits={available}
                running={running}
                items={wsDetail?.presyo_bom_items ?? []}
                deliverables={wsDetail?.workspace.metadata.presyo_deliverables ?? null}
                onExecuteCard={(cardSlug, uploadList, buildBody) =>
                  executeActionCard(cardSlug, uploadList.length > 0, buildBody, uploadList)
                }
                onPatched={() => {
                  if (wsDetail?.workspace.id) {
                    void loadWalletAndWorkspace(wsDetail.workspace.id);
                  }
                }}
              />
            )}
            <Tabs
              value={activeTab}
              onValueChange={(v) => {
                setActiveTab(v);
                setQueuedFiles([]);
              }}
            >
              <TabsList className="w-full overflow-x-auto">
                <TabsTrigger value="card1" data-testid="tab-card1">
                  {agentCode === 'socmed' ? '1. 7-Day Posts' : '1. Scan DTR'}
                </TabsTrigger>
                <TabsTrigger value="card2" data-testid="tab-card2">
                  {agentCode === 'socmed' ? '2. Ad Hooks' : '2. Compute Payroll'}
                </TabsTrigger>
                <TabsTrigger value="card3" data-testid="tab-card3">
                  {agentCode === 'socmed' ? '3. 30-Day Calendar' : '3. PDF Payslips'}
                </TabsTrigger>
                {agentCode === 'payroll' && (
                  <TabsTrigger value="pro" data-testid="tab-payroll-pro">
                    Sweldo Pro (2316/1601-C)
                  </TabsTrigger>
                )}
              </TabsList>

            {/* ================= CARD 1 ================= */}
            <TabsContent value="card1">
              <Card className="cattleya-sheet rounded-t-none border-t-0">
                <CardHeader className="border-b border-[#E3EAF3]">
                  <div className="flex items-baseline justify-between gap-2">
                    <CardTitle>
                      {agentCode === 'socmed' ? '7-Day Product Posts' : 'Scan DTR'}
                    </CardTitle>
                    <span className="tabular-nums text-xs font-semibold text-[#1D3557] shrink-0">
                      {agentCode === 'socmed' ? '5 cr' : '2 cr / pg'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {agentCode === 'socmed' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label>Product</Label>
                        <Input value={productName} onChange={(e) => setProductName(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label>Price (₱)</Label>
                        <Input className="tabular-nums" value={pricePhp} onChange={(e) => setPricePhp(e.target.value)} />
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <Label>Promo</Label>
                        <Textarea value={promoNote} onChange={(e) => setPromoNote(e.target.value)} />
                      </div>
                    </div>
                  )}

                  <BatchDropzone
                    accept={agentCode === 'socmed' ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,application/pdf,text/csv'}
                    allowCsv={agentCode === 'payroll'}
                    samplePreset={agentCode === 'socmed' ? 'product-photos' : 'dtr'}
                    maxFiles={agentCode === 'socmed' ? 5 : 20}
                    unitLabel={agentCode === 'socmed' ? '5 cr' : '2 cr / pg'}
                    estimateCredits={(files) => {
                      if (agentCode === 'socmed') return 5;
                      return files.reduce(
                        (s, f) => s + (f.mimeType === 'text/csv' ? Math.max(1, Math.ceil(f.csvRowCount / 100)) : f.pageCount * 2),
                        0,
                      );
                    }}
                    availableCredits={available}
                    queuedFiles={queuedFiles}
                    onFilesChange={setQueuedFiles}
                    disabled={running}
                  />

                  <Button
                    className="w-full"
                    disabled={running || (agentCode !== 'socmed' && queuedFiles.length === 0)}
                    data-testid="run-card1-btn"
                    onClick={() => {
                      if (agentCode === 'socmed') {
                        void executeActionCard('product-7day-posts', queuedFiles.length > 0, (wsId, artifactIds) => ({
                          workspace_id: wsId,
                          artifact_ids: artifactIds,
                          product_name: productName,
                          price_php: pricePhp,
                          promo_note: promoNote,
                        }));
                      } else {
                        void executeActionCard('scan-dtr', true, (wsId, artifactIds) => ({ workspace_id: wsId, artifact_ids: artifactIds }));
                      }
                    }}
                  >
                    <Play className="h-4 w-4" />
                    {agentCode === 'socmed' ? 'Generate Posts · 5 cr' : 'Scan DTR'}
                  </Button>
                </CardContent>
              </Card>
            </TabsContent>

            {/* ================= CARD 2 ================= */}
            <TabsContent value="card2">
              <Card className="cattleya-sheet rounded-t-none border-t-0">
                <CardHeader className="border-b border-[#E3EAF3]">
                  <div className="flex items-baseline justify-between gap-2">
                    <CardTitle>
                      {agentCode === 'socmed' ? 'Promo Ad Hooks' : 'Compute Payroll'}
                    </CardTitle>
                    <span className="tabular-nums text-xs font-semibold text-[#1D3557] shrink-0">
                      {agentCode === 'socmed' ? '2 cr' : '5 cr'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {agentCode === 'socmed' && (
                    <>
                      <div className="space-y-1.5">
                        <Label>Promo</Label>
                        <Input value={promoMechanic} onChange={(e) => setPromoMechanic(e.target.value)} />
                      </div>
                      <Button
                        className="w-full"
                        disabled={running}
                        onClick={() =>
                          void executeActionCard('promo-ad-hooks', false, (wsId) => ({
                            workspace_id: wsId,
                            promo_mechanic: promoMechanic,
                            product_brief: productName,
                          }))
                        }
                      >
                        <Play className="h-4 w-4" /> Generate Hooks · 2 cr
                      </Button>
                    </>
                  )}

                  {agentCode === 'payroll' && (
                    <>
                      {unresolvedDtrs.length > 0 && (
                        <Alert variant="warning" data-testid="unresolved-dtr-alert">
                          <AlertDescription>
                            Missing time-out: {unresolvedDtrs.map((u) => u.employee_name_raw).join(', ')}
                          </AlertDescription>
                        </Alert>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <Label>Daily rate (₱)</Label>
                          <Input type="number" className="tabular-nums" value={dailyRatePhp} onChange={(e) => setDailyRatePhp(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label>Vale / Cash advance (₱)</Label>
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            className="tabular-nums"
                            data-testid="payroll-vale-input"
                            value={valePhp}
                            onChange={(e) => setValePhp(e.target.value)}
                          />
                        </div>
                        <div className="flex items-center justify-between rounded-[5px] border border-[#D5DFEC] bg-[#F4F6F9] px-3 py-2">
                          <Label>Minimum Wage (Tax Exempt)</Label>
                          <Switch checked={isMwe} onCheckedChange={setIsMwe} />
                        </div>
                      </div>

                      <Button
                        className="w-full"
                        disabled={running || !workspaceId || (wsDetail?.dtr_rows?.length ?? 0) === 0}
                        data-testid="compute-payroll-btn"
                        onClick={() => {
                          const names = Array.from(new Set((wsDetail?.dtr_rows ?? []).map((d) => d.employee_name_raw)));
                          const today = toManilaDateString();
                          const valeCentavos = pesosToCentavos(valePhp || '0');
                          void executeActionCard('compute-payroll', false, (wsId) => ({
                            workspace_id: wsId,
                            period_start: today,
                            period_end: today,
                            cutoff_label: 'Akinse / Katapusan Cutoff',
                            employees: names.map((name) => ({
                              employee_name: name,
                              daily_rate_centavos: pesosToCentavos(dailyRatePhp || '645'),
                              is_minimum_wage_earner: isMwe,
                              apply_statutory_deductions: true,
                              cash_advance_centavos: valeCentavos,
                              payout_account: 'GCash 0917-000-0000',
                            })),
                          }));
                        }}
                      >
                        <Play className="h-4 w-4" /> Compute Payroll · 5 cr
                      </Button>

                      {latestRun && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#D5DFEC] border-l-[3px] border-l-[#1D3557] bg-white p-3 text-xs">
                          <div className="tabular-nums space-y-0.5">
                            <p className="font-semibold text-[#0F1D30]">
                              Total Net: {formatPhp(latestRun.total_net_centavos)}
                            </p>
                            <p className="text-[#52627A]">Gross: {formatPhp(latestRun.total_gross_centavos)}</p>
                          </div>
                          <Button variant="outline" size="sm" onClick={() => setActiveTab('card3')}>
                            Open PDF Payslips
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* ================= CARD 3 ================= */}
            <TabsContent value="card3">
              <Card className="cattleya-sheet rounded-t-none border-t-0">
                <CardHeader className="border-b border-[#E3EAF3]">
                  <div className="flex items-baseline justify-between gap-2">
                    <CardTitle>
                      {agentCode === 'socmed' ? '30-Day Payday Calendar' : 'PDF Payslips'}
                    </CardTitle>
                    <span className="tabular-nums text-xs font-semibold text-[#1D3557] shrink-0">
                      {agentCode === 'socmed' ? '2 cr' : '1 cr / emp'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {agentCode === 'socmed' && (
                    <>
                      <div className="space-y-1">
                        <Label>Campaign goal</Label>
                        <Input value={calendarGoal} onChange={(e) => setCalendarGoal(e.target.value)} />
                      </div>
                      <Button
                        className="w-full"
                        disabled={running}
                        onClick={() =>
                          void executeActionCard('campaign-30day-calendar', false, (wsId) => ({
                            workspace_id: wsId,
                            start_date: toManilaDateString(),
                            campaign_goal: calendarGoal,
                          }))
                        }
                      >
                        <Play className="h-4 w-4" /> Generate Calendar · 2 cr
                      </Button>
                    </>
                  )}

                  {agentCode === 'payroll' && (
                    <>
                      <Button
                        className="w-full"
                        disabled={running || !latestRun}
                        data-testid="generate-payslips-btn"
                        onClick={() =>
                          void executeActionCard('generate-payslips', false, (wsId) => ({
                            workspace_id: wsId,
                            payroll_run_id: latestRun?.id,
                          }))
                        }
                      >
                        <Play className="h-4 w-4" />
                        {latestRun?.payslips_generated_at
                          ? 'Payslips Ready'
                          : `Generate Payslips · ${wsDetail?.payroll_run_items.length ?? 0} cr`}
                      </Button>
                      {(wsDetail?.payroll_run_items ?? []).map((item) => (
                        <div
                          key={item.id}
                          className="rounded-[4px] border border-[#D5DFEC] border-l-[3px] border-l-[#1D3557] bg-white p-3.5 text-xs space-y-1"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-display text-sm font-bold text-[#0F1D30]">{item.employee_name}</span>
                            <span className="font-display text-sm font-extrabold tabular-nums text-[#0F1D30] ledger-double-rule">
                              {formatPhp(item.net_pay_centavos)}
                            </span>
                          </div>
                          <p className="tabular-nums text-[#52627A]">
                            Gross {formatPhp(item.gross_pay_centavos)} · Deductions{' '}
                            {formatPhp(Math.max(0, item.gross_pay_centavos - item.net_pay_centavos))}
                          </p>
                        </div>
                      ))}
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {agentCode === 'payroll' && (
              <TabsContent value="pro">
                <PayrollProDesk
                  workspaceId={wsDetail?.workspace.id ?? workspaceId}
                  availableCredits={available}
                  running={running}
                  proSummary={wsDetail?.workspace.metadata.payroll_pro_summary ?? null}
                  hasPayrollItems={(wsDetail?.payroll_run_items.length ?? 0) > 0}
                  onExecuteCard={(cardSlug, uploadList, buildBody) =>
                    executeActionCard(cardSlug, uploadList.length > 0, buildBody, uploadList)
                  }
                />
              </TabsContent>
            )}
          </Tabs>
          </div>
        )}

        {wsDetail && agentCode === 'socmed' && socmedRowsToShow.length > 0 && (
          <SocmedEditableTable
            workspaceId={wsDetail.workspace.id}
            rows={socmedRowsToShow}
            onReload={() => void loadWalletAndWorkspace(wsDetail.workspace.id)}
          />
        )}

        {wsDetail && agentCode === 'payroll' && wsDetail.dtr_rows.length > 0 && (
          <DtrEditableTable
            workspaceId={wsDetail.workspace.id}
            rows={wsDetail.dtr_rows}
            onReload={() => void loadWalletAndWorkspace(wsDetail.workspace.id)}
          />
        )}

        {wsDetail &&
          (latestDeliverables !== null ||
            (wsDetail.bookkeeping_entries?.length ?? 0) > 0 ||
            (wsDetail.bir_shield_items?.length ?? 0) > 0 ||
            (wsDetail.legal_shield_items?.length ?? 0) > 0 ||
            (wsDetail.presyo_bom_items?.length ?? 0) > 0 ||
            wsDetail.receipt_rows.length > 0 ||
            wsDetail.bank_transactions.length > 0 ||
            wsDetail.socmed_outputs.length > 0 ||
            wsDetail.dtr_rows.length > 0 ||
            wsDetail.payroll_run_items.length > 0) && (
            <ZeroCreditExportBar
              workspaceId={wsDetail.workspace.id}
              agentCode={agentCode}
              hasPayrollPdf={Boolean(latestRun?.payslips_generated_at)}
              hasPresyoPdf={Boolean(
                (wsDetail.presyo_bom_items?.length ?? 0) > 0 ||
                  wsDetail.workspace.metadata.presyo_deliverables,
              )}
            />
          )}
      </main>

      <TopUpModal
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        agent={agentCode}
        reasonMessage={topUpReason}
        workspaceId={workspaceId}
        initialPromoCode={topUpInitialPromo}
      />
    </div>
  );
}

export default function AgentWorkspacePage() {
  const params = useParams<{ agent: string }>();
  if (!['accountant', 'socmed', 'payroll', 'legal'].includes(params.agent)) {
    notFound();
  }
  return (
    <Suspense fallback={<PalodPageLoader label="Opening agent folder..." />}>
      <AgentWorkspaceInner />
    </Suspense>
  );
}
