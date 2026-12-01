import { useCallback, useEffect, useMemo, useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import { modelsForSlot } from '../amplify/functions/api/core/modelRegistry';
import type {
  AgeBand,
  BookLanguage,
  BuiltinSkillConfig,
  InstallationMode,
  ModelRoutingConfig,
  RouteCandidate,
  RouteSlot,
  ServerConfig,
  SkillScope,
  VerifiedReferenceEntry,
} from '../amplify/functions/api/core/types';
import {
  type AdminGroupCode,
  type AdminGroupSummary,
  type AdminSummaryResponse,
  type CreateCodeResponse,
  type PublicInstallation,
  type RotateCodeResponse,
  type UpdateCodeInput,
  type UpdateGroupInput,
  type UpdateInstallationInput,
  createActivationCode,
  fetchAdminConfig,
  fetchAdminExport,
  fetchAdminFeedback,
  fetchAdminSummary,
  rotateActivationGroupCode,
  updateActivationCode,
  updateActivationGroup,
  updateAdminConfig,
  testAdminRouting,
  type RoutingTestResult,
  updateInstallation,
} from './api';

type TabId = 'groups' | 'usage' | 'routing' | 'skills' | 'feedback';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'groups', label: 'Activation Groups & Devices' },
  { id: 'usage', label: 'Usage, Tokens & Skill Logs' },
  { id: 'routing', label: 'Models & Routing' },
  { id: 'skills', label: 'Built-in Skills & Kitab/Sunnah Pack' },
  { id: 'feedback', label: 'Feedback' },
];

const SKILL_SCOPES: SkillScope[] = ['outline', 'story', 'cover'];
const BOOK_LANGUAGES: BookLanguage[] = ['ar', 'en'];
const AGE_BANDS: AgeBand[] = ['toddler', 'early', 'middle', 'older'];

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function toggleArrayItem<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export default function App() {
  return (
    <Authenticator hideSignUp>
      {({ signOut, user }) => (
        <AdminDashboard
          username={user?.signInDetails?.loginId || user?.username || 'Owner'}
          onSignOut={() => signOut?.()}
        />
      )}
    </Authenticator>
  );
}

function AdminDashboard({
  username,
  onSignOut,
}: {
  username: string;
  onSignOut: () => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>('groups');
  const [summary, setSummary] = useState<AdminSummaryResponse | null>(null);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [summaryRes, configRes] = await Promise.all([
        fetchAdminSummary(),
        fetchAdminConfig(),
      ]);
      setSummary(summaryRes);
      setConfig(configRes.config);
      setLastRefreshedAt(new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              Bushi Books — Owner Admin
            </h1>
            <p className="text-xs text-slate-500">Signed in as {username}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={loading}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {summary && config && (
          <PilotOverview
            summary={summary}
            config={config}
            refreshedAt={lastRefreshedAt}
            apiStatus={error ? 'error' : loading ? 'checking' : 'connected'}
          />
        )}
        {error && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        {loading && !summary && !config ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading admin dashboard…
          </div>
        ) : (
          <>
            {activeTab === 'groups' && summary && (
              <ActivationGroupsTab
                summary={summary}
                onRefresh={refreshAll}
                onError={setError}
                onNotice={showNotice}
              />
            )}
            {activeTab === 'usage' && summary && (
              <UsageTab summary={summary} onError={setError} onNotice={showNotice} />
            )}
            {activeTab === 'routing' && config && (
              <RoutingTab
                config={config}
                onConfigUpdated={setConfig}
                onError={setError}
                onNotice={showNotice}
              />
            )}
            {activeTab === 'feedback' && <FeedbackTab onError={setError} />}
            {activeTab === 'skills' && config && (
              <SkillsAndPackTab
                config={config}
                onConfigUpdated={setConfig}
                onError={setError}
                onNotice={showNotice}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

function FeedbackTab({ onError }: { onError: (msg: string | null) => void }) {
  const [feedback, setFeedback] = useState<import('../amplify/functions/api/core/types').FeedbackRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetchAdminFeedback()
      .then((result) => setFeedback(result.feedback))
      .catch((err) => onError(err instanceof Error ? err.message : 'Failed to load feedback'))
      .finally(() => setLoading(false));
  }, [onError]);

  if (loading) {
    return <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Loading feedback…</div>;
  }

  if (feedback.length === 0) {
    return <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No feedback yet.</div>;
  }

  return (
    <section className="space-y-3">
      {feedback.map((item) => (
        <article key={item.feedbackId} className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-1 text-[11px] font-bold ${item.type === 'issue' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                {item.type === 'issue' ? 'Issue' : 'Suggestion'}
              </span>
              <span className="text-xs font-medium text-slate-500">{item.screen}</span>
            </div>
            <time className="text-xs text-slate-400">{formatDateTime(item.createdAt)}</time>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-sm text-slate-800">{item.message}</p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span>{item.appVersion || 'Unknown version'}</span>
            <span>{item.os || 'Unknown OS'}</span>
            <span>{item.language.toUpperCase()}</span>
            {item.bookId ? <span>Book: {item.bookId}</span> : null}
          </div>
          {item.screenshot ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-semibold text-indigo-600">View screenshot</summary>
              <img
                src={`data:image/jpeg;base64,${item.screenshot}`}
                alt="Feedback screenshot"
                className="mt-2 max-h-[520px] max-w-full rounded border border-slate-200 object-contain"
              />
            </details>
          ) : null}
        </article>
      ))}
    </section>
  );
}

function PilotOverview({
  summary,
  config,
  refreshedAt,
  apiStatus,
}: {
  summary: AdminSummaryResponse;
  config: ServerConfig;
  refreshedAt: string | null;
  apiStatus: 'connected' | 'checking' | 'error';
}) {
  const metrics = [
    {
      label: 'Active installations',
      value: summary.installations.active.toLocaleString(),
      detail: `${summary.installations.total} total installations`,
      valueClass: 'text-slate-900',
    },
    {
      label: 'Books generated today',
      value: summary.overview.booksGeneratedToday.toLocaleString(),
      detail: `UTC · ${summary.overview.todayUtc}`,
      valueClass: 'text-slate-900',
    },
    {
      label: 'AI calls today',
      value: summary.overview.aiCallsToday.toLocaleString(),
      detail: 'All generation and supporting tasks',
      valueClass: 'text-slate-900',
    },
    {
      label: 'Errors · last 24 hours',
      value: summary.overview.errorsLast24Hours.toLocaleString(),
      detail: 'Provider failures recorded',
      valueClass: summary.overview.errorsLast24Hours > 0 ? 'text-red-700' : 'text-emerald-700',
    },
  ];

  return (
    <section className="mb-6 space-y-3" aria-label="Pilot overview">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Pilot Overview</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            A quick view of installation activity and service usage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span
            className={`inline-flex items-center gap-1.5 ${
              apiStatus === 'connected'
                ? 'text-emerald-700'
                : apiStatus === 'error'
                  ? 'text-red-700'
                  : 'text-slate-500'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                apiStatus === 'connected'
                  ? 'bg-emerald-500'
                  : apiStatus === 'error'
                    ? 'bg-red-500'
                    : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            {apiStatus === 'connected'
              ? 'Admin API reachable'
              : apiStatus === 'error'
                ? 'Admin API unavailable'
                : 'Checking admin API…'}
          </span>
          <span>Config v{config.version}</span>
          <span>Refreshed {refreshedAt ? formatDateTime(refreshedAt) : '—'}</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map((metric) => (
          <div key={metric.label} className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">{metric.label}</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums ${metric.valueClass}`}>
              {metric.value}
            </div>
            <div className="mt-1 text-xs text-slate-500">{metric.detail}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 1: Activation Groups & Devices                                         */
/* -------------------------------------------------------------------------- */

interface ConfirmAction {
  title: string;
  message: string;
  confirmLabel: string;
  run: () => Promise<void>;
}

interface GroupLimitDraft {
  books: number;
  secondary: number;
}

interface GroupActions {
  saveLimits: (group: AdminGroupSummary, draft: GroupLimitDraft) => void;
  toggleGroupDeveloperMode: (group: AdminGroupSummary, enabled: boolean) => void;
  toggleRedemptions: (group: AdminGroupSummary) => void;
  toggleGroupRevoked: (group: AdminGroupSummary) => void;
  rotate: (group: AdminGroupSummary) => void;
  toggleCodePaused: (code: AdminGroupCode) => void;
  toggleCodeRevoked: (code: AdminGroupCode) => void;
  toggleInstallationDeveloperMode: (inst: PublicInstallation, enabled: boolean) => void;
  toggleInstallationRevoked: (inst: PublicInstallation) => void;
}

const CHIP_TONES = {
  emerald: 'bg-emerald-100 text-emerald-800',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-800',
  slate: 'bg-slate-100 text-slate-700',
} as const;

function StatusChip({
  tone,
  children,
}: {
  tone: keyof typeof CHIP_TONES;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${CHIP_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

function QuotaBar({
  label,
  used,
  limit,
  barClass,
}: {
  label: string;
  used: number;
  limit: number;
  barClass: string;
}) {
  const percent = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-600">
        <span>{label}</span>
        <span className="tabular-nums font-medium text-slate-800">
          {used} / {limit}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, limit)}
        aria-valuenow={Math.min(used, limit)}
        className="h-1.5 overflow-hidden rounded-full bg-slate-100"
      >
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** The only place a plaintext activation code is rendered: the one-time create/rotate response. */
function OneTimeCodePanel({
  code,
  onError,
}: {
  code: string;
  onError: (msg: string | null) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onError('Could not copy to clipboard. Please select and copy manually.');
    }
  };

  return (
    <>
      <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
        Copy this activation code now. It will <strong>not</strong> be shown again after
        you close this dialog.
      </div>
      <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
        <code className="break-all font-mono text-sm font-semibold text-slate-900">
          {code}
        </code>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="shrink-0 rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
    </>
  );
}

function ConfirmDialog({
  action,
  onClose,
}: {
  action: ConfirmAction;
  onClose: () => void;
}) {
  const [running, setRunning] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={action.title}
        className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl"
      >
        <h2 className="text-base font-semibold text-slate-900">{action.title}</h2>
        <p className="mt-2 text-sm text-slate-600">{action.message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => {
              setRunning(true);
              void action
                .run()
                .catch(() => undefined)
                .finally(() => {
                  setRunning(false);
                  onClose();
                });
            }}
            className="rounded-md bg-red-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            {running ? 'Working…' : action.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ActivationGroupsTab({
  summary,
  onRefresh,
  onError,
  onNotice,
}: {
  summary: AdminSummaryResponse;
  onRefresh: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string) => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [codeMode, setCodeMode] = useState<InstallationMode>('teacher');
  const [codeLabel, setCodeLabel] = useState('');
  const [codeLimit, setCodeLimit] = useState(20);
  const [codeSecondaryLimit, setCodeSecondaryLimit] = useState(30);
  const [creatingCode, setCreatingCode] = useState(false);
  const [createdCode, setCreatedCode] = useState<CreateCodeResponse | null>(null);
  const [rotatedCode, setRotatedCode] = useState<RotateCodeResponse | null>(null);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [limitDrafts, setLimitDrafts] = useState<Record<string, GroupLimitDraft>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const handleOpenModal = () => {
    setCodeMode('teacher');
    setCodeLabel('');
    setCodeLimit(20);
    setCodeSecondaryLimit(30);
    setCreatedCode(null);
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    const hadCreated = Boolean(createdCode);
    setModalOpen(false);
    setCreatedCode(null);
    if (hadCreated) {
      void onRefresh();
    }
  };

  const handleCloseRotated = () => {
    setRotatedCode(null);
    void onRefresh();
  };

  const handleCreateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCode(true);
    onError(null);
    try {
      const books = Number(codeLimit);
      const secondary = Number(codeSecondaryLimit);
      const res = await createActivationCode({
        mode: codeMode,
        label: codeLabel.trim() || undefined,
        dailyBookLimit: Number.isInteger(books) && books >= 0 ? books : 20,
        dailySecondaryLimit: Number.isInteger(secondary) && secondary >= 0 ? secondary : 30,
      });
      setCreatedCode(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create activation code');
    } finally {
      setCreatingCode(false);
    }
  };

  const runMutation = async (
    key: string,
    mutate: () => Promise<unknown>,
    successMsg: string,
    fallbackMsg: string,
  ) => {
    setBusyKey(key);
    onError(null);
    try {
      await mutate();
      onNotice(successMsg);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : fallbackMsg);
    } finally {
      setBusyKey(null);
    }
  };

  const patchGroup = (group: AdminGroupSummary, patch: UpdateGroupInput, successMsg: string) =>
    runMutation(
      `group:${group.activationGroupId}`,
      () => updateActivationGroup(group.activationGroupId, patch),
      successMsg,
      'Failed to update activation group',
    );

  const patchCode = (code: AdminGroupCode, patch: UpdateCodeInput, successMsg: string) =>
    runMutation(
      `code:${code.codeId}`,
      () => updateActivationCode(code.codeId, patch),
      successMsg,
      'Failed to update activation code',
    );

  const patchInstallation = (
    inst: PublicInstallation,
    patch: UpdateInstallationInput,
    successMsg: string,
  ) =>
    runMutation(
      `inst:${inst.installationId}`,
      () => updateInstallation(inst.installationId, patch),
      successMsg,
      'Failed to update installation',
    );

  const actions: GroupActions = {
    saveLimits: (group, draft) => {
      if (
        !Number.isInteger(draft.books) ||
        draft.books < 0 ||
        !Number.isInteger(draft.secondary) ||
        draft.secondary < 0
      ) {
        onError('Daily limits must be non-negative whole numbers.');
        return;
      }
      void patchGroup(
        group,
        { dailyBookLimit: draft.books, dailySecondaryLimit: draft.secondary },
        'Shared daily limits saved.',
      );
    },
    toggleGroupDeveloperMode: (group, enabled) => {
      void patchGroup(
        group,
        { developerModeEnabled: enabled },
        enabled
          ? 'Developer Mode enabled for the group.'
          : 'Developer Mode disabled for the group.',
      );
    },
    toggleRedemptions: (group) => {
      void patchGroup(
        group,
        { redemptionsPaused: !group.redemptionsPaused },
        group.redemptionsPaused
          ? 'New redemptions resumed.'
          : 'New redemptions paused. Activated devices keep working.',
      );
    },
    toggleGroupRevoked: (group) => {
      if (group.revoked) {
        void patchGroup(group, { revoked: false }, 'Group restored. Its devices regain AI access.');
        return;
      }
      setConfirmAction({
        title: `Revoke "${group.label}"?`,
        message: `All ${group.installationCount} device(s) in this group immediately lose AI access and fall back to read-only. You can restore the group later.`,
        confirmLabel: 'Revoke group',
        run: () =>
          patchGroup(group, { revoked: true }, 'Group revoked. Its devices are read-only until restored.'),
      });
    },
    rotate: (group) => {
      setConfirmAction({
        title: `Rotate code for "${group.label}"?`,
        message:
          'Every active code in this group will be revoked and a fresh code issued. Devices that already activated keep working. The new code is shown only once, so copy it before closing the dialog.',
        confirmLabel: 'Rotate code',
        run: async () => {
          setBusyKey(`group:${group.activationGroupId}`);
          onError(null);
          try {
            const res = await rotateActivationGroupCode(group.activationGroupId);
            setRotatedCode(res);
          } catch (err) {
            onError(err instanceof Error ? err.message : 'Failed to rotate activation code');
          } finally {
            setBusyKey(null);
          }
        },
      });
    },
    toggleCodePaused: (code) => {
      void patchCode(
        code,
        { redemptionsPaused: !code.redemptionsPaused },
        code.redemptionsPaused
          ? 'Code redemptions resumed.'
          : 'Code redemptions paused. Activated devices keep working.',
      );
    },
    toggleCodeRevoked: (code) => {
      if (code.revoked) {
        void patchCode(code, { revoked: false }, 'Code restored.');
        return;
      }
      setConfirmAction({
        title: `Revoke code ${code.codePreview}?`,
        message:
          'New devices will no longer be able to activate with this code. Devices that already activated keep working.',
        confirmLabel: 'Revoke code',
        run: () => patchCode(code, { revoked: true }, 'Code revoked.'),
      });
    },
    toggleInstallationDeveloperMode: (inst, enabled) => {
      void patchInstallation(
        inst,
        { developerModeEnabled: enabled },
        enabled
          ? 'Developer Mode enabled for this device.'
          : 'Developer Mode disabled for this device.',
      );
    },
    toggleInstallationRevoked: (inst) => {
      const name = inst.displayName || inst.label || inst.installationId;
      if (inst.revoked) {
        void patchInstallation(inst, { revoked: false }, 'Device restored.');
        return;
      }
      setConfirmAction({
        title: `Revoke "${name}"?`,
        message:
          'This device immediately loses AI access and falls back to read-only. Other devices in its group keep working. You can restore it later.',
        confirmLabel: 'Revoke device',
        run: () => patchInstallation(inst, { revoked: true }, 'Device revoked.'),
      });
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
          <span>
            Groups: <strong className="text-slate-900">{summary.groups.total}</strong>{' '}
            <span className="text-xs">
              (<span className="text-emerald-700">{summary.groups.active} active</span>,{' '}
              <span className="text-amber-700">{summary.groups.paused} paused</span>,{' '}
              <span className="text-red-700">{summary.groups.revoked} revoked</span>)
            </span>
          </span>
          <span>
            Devices: <strong className="text-slate-900">{summary.installations.total}</strong>{' '}
            <span className="text-xs">
              ({summary.installations.active} active, {summary.installations.revoked} revoked)
            </span>
          </span>
          <span>
            Codes: <strong className="text-slate-900">{summary.codes.total}</strong>{' '}
            <span className="text-xs">
              ({summary.codes.redeemed} redeemed, {summary.codes.revoked} revoked)
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={handleOpenModal}
          className="rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          Generate Activation Code
        </button>
      </div>

      <p className="text-xs text-slate-500">
        Each activation group owns a shared daily allowance across all of its devices.
        Pausing redemptions blocks new activations only — devices that already activated
        keep working. Revoking a group or device cuts its AI access.
      </p>

      {summary.groups.list.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No activation groups yet. Generate an activation code to create the first group.
        </div>
      ) : (
        <div className="space-y-3">
          {summary.groups.list.map((group) => (
            <GroupCard
              key={group.activationGroupId}
              group={group}
              expanded={Boolean(expandedGroups[group.activationGroupId])}
              onToggleExpand={() =>
                setExpandedGroups((prev) => ({
                  ...prev,
                  [group.activationGroupId]: !prev[group.activationGroupId],
                }))
              }
              busyKey={busyKey}
              draft={
                limitDrafts[group.activationGroupId] ?? {
                  books: group.dailyBookLimit,
                  secondary: group.dailySecondaryLimit,
                }
              }
              onDraftChange={(draft) =>
                setLimitDrafts((prev) => ({ ...prev, [group.activationGroupId]: draft }))
              }
              actions={actions}
            />
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">
              Generate Activation Code
            </h2>

            {!createdCode ? (
              <form onSubmit={(e) => void handleCreateCode(e)} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Mode
                  </label>
                  <select
                    value={codeMode}
                    onChange={(e) => setCodeMode(e.target.value as InstallationMode)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="teacher">teacher</option>
                    <option value="family">family</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Label
                  </label>
                  <input
                    type="text"
                    value={codeLabel}
                    onChange={(e) => setCodeLabel(e.target.value)}
                    placeholder="e.g. Al-Noor Family"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Daily Book Limit
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      value={codeLimit}
                      onChange={(e) => setCodeLimit(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Daily Extra Ops Limit
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      value={codeSecondaryLimit}
                      onChange={(e) => setCodeSecondaryLimit(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <p className="text-xs text-slate-500">
                  Limits are shared across every device that activates with this code.
                </p>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingCode}
                    className="rounded-md bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {creatingCode ? 'Generating…' : 'Generate'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <OneTimeCodePanel code={createdCode.code} onError={onError} />

                <div className="text-xs text-slate-600">
                  Mode: <strong>{createdCode.mode}</strong> · Books:{' '}
                  <strong>{createdCode.dailyBookLimit}</strong>/day · Extra ops:{' '}
                  <strong>{createdCode.dailySecondaryLimit}</strong>/day
                  {createdCode.label ? ` · Label: ${createdCode.label}` : ''}
                </div>

                <div className="text-xs text-slate-500">
                  Activation group:{' '}
                  <span className="font-mono text-slate-700">
                    {createdCode.activationGroupId}
                  </span>
                </div>

                <p className="text-xs text-slate-500">
                  This code can activate unlimited devices. Every device in the group
                  shares the daily allowance.
                </p>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="rounded-md bg-slate-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {rotatedCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">
              New Activation Code
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Previous codes in this group were revoked. Devices that already activated
              keep working.
            </p>
            <div className="mt-4 space-y-4">
              <OneTimeCodePanel code={rotatedCode.code} onError={onError} />
              <div className="text-xs text-slate-500">
                Activation group:{' '}
                <span className="font-mono text-slate-700">
                  {rotatedCode.activationGroupId}
                </span>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={handleCloseRotated}
                  className="rounded-md bg-slate-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmAction && (
        <ConfirmDialog action={confirmAction} onClose={() => setConfirmAction(null)} />
      )}
    </div>
  );
}

function GroupCard({
  group,
  expanded,
  onToggleExpand,
  busyKey,
  draft,
  onDraftChange,
  actions,
}: {
  group: AdminGroupSummary;
  expanded: boolean;
  onToggleExpand: () => void;
  busyKey: string | null;
  draft: GroupLimitDraft;
  onDraftChange: (draft: GroupLimitDraft) => void;
  actions: GroupActions;
}) {
  const groupBusy = busyKey === `group:${group.activationGroupId}`;
  const limitsChanged =
    draft.books !== group.dailyBookLimit || draft.secondary !== group.dailySecondaryLimit;

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded={expanded}
              aria-label={`${expanded ? 'Hide' : 'Show'} codes and devices for ${group.label}`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-300 text-slate-500 hover:bg-slate-100"
            >
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`}
              >
                <path
                  fillRule="evenodd"
                  d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.168 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
            <span className="font-medium text-slate-900">
              {group.label || 'Unnamed group'}
            </span>
            <StatusChip
              tone={group.revoked ? 'red' : group.redemptionsPaused ? 'amber' : 'emerald'}
            >
              {group.revoked ? 'Revoked' : group.redemptionsPaused ? 'Paused' : 'Active'}
            </StatusChip>
            {group.legacy && <StatusChip tone="slate">Legacy pilot</StatusChip>}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span className="font-mono text-slate-600">
              {group.codes.length > 0
                ? group.codes.map((code) => code.codePreview).join(' · ')
                : 'No codes'}
            </span>
            <span>
              <strong className="text-slate-700">{group.activeInstallations}</strong> active
              / {group.installationCount} device{group.installationCount === 1 ? '' : 's'}
            </span>
            <span>Created {formatDateTime(group.createdAt)}</span>
            <span>Updated {formatDateTime(group.updatedAt)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={groupBusy}
            onClick={() => actions.toggleRedemptions(group)}
            title="Blocks new device activations only. Devices that already activated keep working."
            className={`rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
              group.redemptionsPaused
                ? 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                : 'border border-amber-300 text-amber-700 hover:bg-amber-50'
            }`}
          >
            {group.redemptionsPaused ? 'Resume redemptions' : 'Pause redemptions'}
          </button>
          <button
            type="button"
            disabled={groupBusy}
            onClick={() => actions.rotate(group)}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            Rotate code
          </button>
          <button
            type="button"
            disabled={groupBusy}
            onClick={() => actions.toggleGroupRevoked(group)}
            className={`rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
              group.revoked
                ? 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                : 'border border-red-300 text-red-700 hover:bg-red-50'
            }`}
          >
            {group.revoked ? 'Unrevoke group' : 'Revoke group'}
          </button>
        </div>
      </div>

      <div className="grid gap-3 border-t border-slate-100 px-4 py-3 sm:grid-cols-2">
        <QuotaBar
          label="Books today (shared)"
          used={group.todayQuota.books.used}
          limit={group.todayQuota.books.limit}
          barClass="bg-indigo-500"
        />
        <QuotaBar
          label="Extra operations today (shared)"
          used={group.todayQuota.secondary.used}
          limit={group.todayQuota.secondary.limit}
          barClass="bg-amber-500"
        />
      </div>

      {expanded && (
        <div className="space-y-5 border-t border-slate-200 bg-slate-50/60 p-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor={`group-books-${group.activationGroupId}`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Daily book limit (shared)
                </label>
                <input
                  id={`group-books-${group.activationGroupId}`}
                  type="number"
                  min={0}
                  max={10000}
                  step={1}
                  value={draft.books}
                  disabled={groupBusy}
                  onChange={(e) => onDraftChange({ ...draft, books: Number(e.target.value) })}
                  className="mt-1 w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor={`group-secondary-${group.activationGroupId}`}
                  className="block text-xs font-medium text-slate-700"
                >
                  Daily extra ops limit (shared)
                </label>
                <input
                  id={`group-secondary-${group.activationGroupId}`}
                  type="number"
                  min={0}
                  max={10000}
                  step={1}
                  value={draft.secondary}
                  disabled={groupBusy}
                  onChange={(e) =>
                    onDraftChange({ ...draft, secondary: Number(e.target.value) })
                  }
                  className="mt-1 w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <button
                type="button"
                disabled={groupBusy || !limitsChanged}
                onClick={() => actions.saveLimits(group, draft)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                Save limits
              </button>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={group.developerModeEnabled}
                  disabled={groupBusy}
                  onChange={(e) => actions.toggleGroupDeveloperMode(group, e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Developer Mode for all devices
              </label>
            </div>
            <p className="text-xs text-slate-500">
              The daily allowance is shared by every device in this group. A device can
              override Developer Mode individually below.
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Activation codes ({group.codes.length})
            </h3>
            {group.codes.length === 0 ? (
              <p className="text-xs text-slate-500">No codes linked to this group.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Preview</th>
                      <th className="px-3 py-2">Label</th>
                      <th className="px-3 py-2">Mode</th>
                      <th className="px-3 py-2">Redemptions</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Created</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {group.codes.map((code) => {
                      const codeBusy = busyKey === `code:${code.codeId}`;
                      return (
                        <tr key={code.codeId} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-slate-800">
                            {code.codePreview}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{code.label || '—'}</td>
                          <td className="px-3 py-2 text-slate-700">{code.mode}</td>
                          <td className="px-3 py-2 text-slate-600">
                            {code.redemptionCount ?? (code.redeemedAt ? 1 : 0)}
                            {code.lastRedeemedAt
                              ? ` · last ${formatDateTime(code.lastRedeemedAt)}`
                              : code.redeemedAt
                                ? ` · ${formatDateTime(code.redeemedAt)}`
                                : ''}
                          </td>
                          <td className="px-3 py-2">
                            <StatusChip
                              tone={
                                code.revoked
                                  ? 'red'
                                  : code.redemptionsPaused
                                    ? 'amber'
                                    : 'emerald'
                              }
                            >
                              {code.revoked
                                ? 'Revoked'
                                : code.redemptionsPaused
                                  ? 'Paused'
                                  : 'Active'}
                            </StatusChip>
                            {code.rotatedAt && (
                              <div className="mt-0.5 text-[10px] text-slate-400">
                                Rotated {formatDateTime(code.rotatedAt)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-500">
                            {formatDateTime(code.createdAt)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={codeBusy}
                                onClick={() => actions.toggleCodePaused(code)}
                                title="Blocks new activations with this code only. Activated devices keep working."
                                className={`rounded px-2 py-0.5 font-medium disabled:opacity-50 ${
                                  code.redemptionsPaused
                                    ? 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                    : 'border border-amber-300 text-amber-700 hover:bg-amber-50'
                                }`}
                              >
                                {code.redemptionsPaused ? 'Resume' : 'Pause'}
                              </button>
                              <button
                                type="button"
                                disabled={codeBusy}
                                onClick={() => actions.toggleCodeRevoked(code)}
                                className={`rounded px-2 py-0.5 font-medium disabled:opacity-50 ${
                                  code.revoked
                                    ? 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                    : 'border border-red-300 text-red-700 hover:bg-red-50'
                                }`}
                              >
                                {code.revoked ? 'Unrevoke' : 'Revoke'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Devices ({group.installations.length})
            </h3>
            {group.installations.length === 0 ? (
              <p className="text-xs text-slate-500">
                No devices have activated with this group's codes yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Device</th>
                      <th className="px-3 py-2">Mode</th>
                      <th className="px-3 py-2">OS / App</th>
                      <th className="px-3 py-2">Contact Email</th>
                      <th className="px-3 py-2">Last Active</th>
                      <th className="px-3 py-2">Developer Mode</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {group.installations.map((inst) => {
                      const instBusy = busyKey === `inst:${inst.installationId}`;
                      const devMode = inst.developerModeEnabled ?? group.developerModeEnabled;
                      return (
                        <tr key={inst.installationId} className="hover:bg-slate-50">
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">
                              {inst.displayName || inst.label || 'Unnamed device'}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {inst.installationId}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{inst.mode}</td>
                          <td className="px-3 py-2 text-slate-600">
                            {inst.os || '—'}
                            {inst.appVersion ? ` · ${inst.appVersion}` : ''}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {inst.email || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {formatDateTime(inst.lastActiveAt)}
                          </td>
                          <td className="px-3 py-2">
                            <label className="flex items-center gap-1.5 text-slate-700">
                              <input
                                type="checkbox"
                                checked={devMode}
                                disabled={instBusy}
                                onChange={(e) =>
                                  actions.toggleInstallationDeveloperMode(inst, e.target.checked)
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300"
                              />
                              {devMode ? 'On' : 'Off'}
                            </label>
                            {inst.developerModeEnabled === undefined && (
                              <div className="text-[10px] text-slate-400">inherits group</div>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <StatusChip tone={inst.revoked ? 'red' : 'emerald'}>
                              {inst.revoked ? 'Revoked' : 'Active'}
                            </StatusChip>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={instBusy}
                              onClick={() => actions.toggleInstallationRevoked(inst)}
                              className={`rounded px-2 py-0.5 font-medium disabled:opacity-50 ${
                                inst.revoked
                                  ? 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                  : 'border border-red-300 text-red-700 hover:bg-red-50'
                              }`}
                            >
                              {inst.revoked ? 'Unrevoke' : 'Revoke'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 2: Usage, Tokens & Skill Logs                                          */
/* -------------------------------------------------------------------------- */

function UsageTab({
  summary,
  onError,
  onNotice,
}: {
  summary: AdminSummaryResponse;
  onError: (msg: string | null) => void;
  onNotice: (msg: string) => void;
}) {
  const [exporting, setExporting] = useState(false);

  // The flat installation list is gone; resolve device names through the group hierarchy.
  const installationNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const group of summary.groups.list) {
      for (const inst of group.installations) {
        names.set(inst.installationId, inst.displayName || inst.label || inst.installationId);
      }
    }
    return names;
  }, [summary]);

  const todayUtc = new Date().toISOString().slice(0, 10);
  const todayStats = summary.usage.byDay[todayUtc];
  const totalTokens =
    summary.usage.totals.inputTokens + summary.usage.totals.outputTokens;

  const handleExport = async () => {
    setExporting(true);
    onError(null);
    try {
      const data = await fetchAdminExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bushi-books-export-${todayUtc}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotice('Export downloaded.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to export JSON');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Calls Today ({todayUtc})
          </div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">
            {(todayStats?.calls ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Errors today: {todayStats?.errors ?? 0}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Total Tokens
          </div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">
            {totalTokens.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            In: {summary.usage.totals.inputTokens.toLocaleString()} · Out:{' '}
            {summary.usage.totals.outputTokens.toLocaleString()} · Cached:{' '}
            {summary.usage.totals.cachedTokens.toLocaleString()}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Failures
          </div>
          <div className="mt-1 text-2xl font-semibold text-red-700">
            {summary.usage.totals.errors.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Out of {summary.usage.totals.calls.toLocaleString()} total calls
          </div>
        </div>
      </div>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">Recent Errors</h2>
          <span className="text-xs text-slate-500">
            {summary.usage.recentErrors.length} most recent recorded failures
          </span>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          {summary.usage.recentErrors.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-500">
              No errors in the tracked usage records.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Installation</th>
                  <th className="px-4 py-2.5">Task / Model</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.usage.recentErrors.map((u) => (
                  <tr key={u.usageId} className="align-top hover:bg-red-50/40">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {formatDateTime(u.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {installationNames.get(u.installationId) || u.installationId}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{u.task}</div>
                      <div className="mt-0.5 font-mono text-slate-500">{u.model}</div>
                    </td>
                    <td className="max-w-xl break-words px-4 py-3 text-red-800">
                      {u.errorMessage || u.errorCode || 'No error details recorded.'}
                      {u.providerRequestId ? (
                        <div className="mt-1 font-mono text-[10px] text-slate-500">
                          Request: {u.providerRequestId}
                        </div>
                      ) : null}
                      {u.routeAttempts && u.routeAttempts.length > 0 ? (
                        <div className="mt-1 text-[10px] text-slate-600">
                          Attempts: {u.routeAttempts.map((attempt) => `${attempt.provider}/${attempt.model} ${attempt.outcome}${attempt.status ? ` (${attempt.status})` : ''}`).join(' → ')}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-800">Recent Usage</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Task</th>
                <th className="px-4 py-2.5">Model</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Tokens (In / Out / Cached)</th>
                <th className="px-4 py-2.5">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {summary.usage.recent.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No usage records yet.
                  </td>
                </tr>
              ) : (
                summary.usage.recent.map((u) => (
                  <tr key={u.usageId} className="hover:bg-slate-50">
                    <td className="px-4 py-2 text-slate-600">
                      {formatDateTime(u.createdAt)}
                    </td>
                    <td className="px-4 py-2 font-medium text-slate-900">{u.task}</td>
                    <td className="px-4 py-2 font-mono text-slate-700">
                      <div>{u.model}</div>
                      {u.routeAttempts && u.routeAttempts.length > 1 ? (
                        <div className="mt-1 font-sans text-[10px] text-slate-500">
                          {u.routeAttempts.map((attempt) => `${attempt.provider}/${attempt.model} ${attempt.outcome}${attempt.status ? ` (${attempt.status})` : ''}`).join(' → ')}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 font-medium ${
                          u.status === 'ok'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-slate-700">
                      {u.inputTokens.toLocaleString()} /{' '}
                      {u.outputTokens.toLocaleString()} /{' '}
                      {u.cachedTokens.toLocaleString()}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{u.durationMs} ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-800">
            Teacher Custom Skills Log
          </h2>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {exporting ? 'Exporting…' : 'Export JSON'}
          </button>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Installation</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Raw Text</th>
                <th className="px-4 py-2.5">Compiled Title / Tags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {summary.teacherSkillLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No teacher skill logs recorded yet.
                  </td>
                </tr>
              ) : (
                summary.teacherSkillLogs.map((log) => (
                  <tr key={log.logId} className="align-top hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-2 text-slate-800">
                      {log.installationLabel || log.installationId}
                    </td>
                    <td className="px-4 py-2 text-slate-700">{log.mode}</td>
                    <td className="px-4 py-2 font-medium text-slate-900">
                      {log.action}
                    </td>
                    <td className="max-w-xs px-4 py-2 text-slate-700">
                      {log.rawText}
                    </td>
                    <td className="px-4 py-2 text-slate-700">
                      {log.compiled ? (
                        <div className="space-y-1">
                          <div className="font-medium text-slate-900">
                            {log.compiled.title}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {log.compiled.appliesTo.map((s) => (
                              <span
                                key={s}
                                className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700"
                              >
                                {s}
                              </span>
                            ))}
                            {log.compiled.ageBands.map((b) => (
                              <span
                                key={b}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700"
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 3: Models & Routing                                                    */
/* -------------------------------------------------------------------------- */

const ROUTING_TASKS: Array<{
  providerKey: Extract<keyof ModelRoutingConfig, `${string}Provider`>;
  modelKey: Extract<keyof ModelRoutingConfig, `${string}Model`>;
  slot: RouteSlot;
  label: string;
}> = [
  { providerKey: 'outlineProvider', modelKey: 'outlineModel', slot: 'outline', label: 'Outline / Story Bible' },
  { providerKey: 'storyProvider', modelKey: 'storyModel', slot: 'story', label: 'Story Writing' },
  { providerKey: 'coverProvider', modelKey: 'coverModel', slot: 'cover', label: 'Cover Image' },
  { providerKey: 'pageImageProvider', modelKey: 'pageImageModel', slot: 'pageImage', label: 'Page Illustrations' },
  { providerKey: 'ttsProvider', modelKey: 'ttsModel', slot: 'tts', label: 'Read Aloud (TTS)' },
  { providerKey: 'sttProvider', modelKey: 'sttModel', slot: 'stt', label: 'Tell Bushi (STT)' },
  { providerKey: 'skillCompileProvider', modelKey: 'skillCompileModel', slot: 'skillCompile', label: 'Skill Compile / Explain' },
];

// Sensible default backups per task, in priority order. The add button picks the first
// entry that is allowlisted and not already in the chain; admins can still override either
// dropdown afterwards. Image slots stay within Alibaba because Gemini can't render images.
const BACKUP_PREFERENCES: Record<RouteSlot, RouteCandidate[]> = {
  outline: [
    { provider: 'alibaba', model: 'qwen3.8-flash' },
    { provider: 'gemini', model: 'gemini-3.8-flash' },
    { provider: 'alibaba', model: 'qwen3.8-max' },
  ],
  story: [
    { provider: 'alibaba', model: 'qwen3.8-flash' },
    { provider: 'gemini', model: 'gemini-3.8-flash' },
    { provider: 'alibaba', model: 'qwen3.8-max' },
  ],
  skillCompile: [
    { provider: 'alibaba', model: 'qwen3.8-flash' },
    { provider: 'gemini', model: 'gemini-3.8-flash' },
    { provider: 'alibaba', model: 'qwen3.8-max' },
  ],
  cover: [
    { provider: 'gemini', model: 'gemini-2.5-flash-image' },
    { provider: 'gemini', model: 'gemini-3.1-flash-image' },
    { provider: 'alibaba', model: 'wan2.7-image' },
    { provider: 'alibaba', model: 'qwen-image-3.0-pro' },
    { provider: 'alibaba', model: 'wan2.7-image-pro' },
  ],
  pageImage: [
    { provider: 'gemini', model: 'gemini-3.1-flash-image' },
    { provider: 'gemini', model: 'gemini-2.5-flash-image' },
    { provider: 'alibaba', model: 'wan2.7-image' },
    { provider: 'alibaba', model: 'qwen-image-3.0-pro' },
    { provider: 'alibaba', model: 'wan2.7-image-pro' },
  ],
  tts: [
    { provider: 'alibaba', model: 'qwen-audio-3.0-tts-plus' },
    { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
  ],
  stt: [
    { provider: 'alibaba', model: 'qwen-audio-3.0-asr-flash' },
    { provider: 'gemini', model: 'gemini-3.8-flash' },
  ],
};

function RoutingTab({
  config,
  onConfigUpdated,
  onError,
  onNotice,
}: {
  config: ServerConfig;
  onConfigUpdated: (cfg: ServerConfig) => void;
  onError: (msg: string | null) => void;
  onNotice: (msg: string) => void;
}) {
  const [draft, setDraft] = useState<ModelRoutingConfig>(config.routing);
  const [saving, setSaving] = useState(false);
  const [newModel, setNewModel] = useState('');
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, RoutingTestResult>>({});

  useEffect(() => {
    setDraft(config.routing);
  }, [config.routing]);

  const runTest = async (key: string, provider: 'alibaba' | 'gemini', model?: string) => {
    setTestingKey(key);
    onError(null);
    try {
      const baseUrl = provider === 'gemini' ? draft.geminiBaseUrl : draft.alibabaBaseUrl;
      const result = await testAdminRouting({ provider, baseUrl, ...(model ? { model } : {}) });
      setTestResults((prev) => ({ ...prev, [key]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [key]: {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: 0,
          durationMs: 0,
          message: err instanceof Error ? err.message : 'Test request failed',
        },
      }));
    } finally {
      setTestingKey(null);
    }
  };

  const renderTestStatus = (key: string) => {
    const res = testResults[key];
    if (!res) return null;
    return (
      <span
        title={res.message}
        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
          res.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
        }`}
      >
        {res.ok ? '✓' : '✕'} {res.status || 'ERR'} · {res.durationMs}ms · {res.message}
      </span>
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    onError(null);
    try {
      const res = await updateAdminConfig({ routing: draft });
      onConfigUpdated(res.config);
      onNotice('Model routing configuration saved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save routing config');
    } finally {
      setSaving(false);
    }
  };

  const modelOptions = (provider: 'alibaba' | 'gemini', slot: RouteSlot, current?: string) => {
    const compatible = modelsForSlot(provider, slot, draft.allowedModels);
    return Array.from(new Set([current, ...compatible].filter((model): model is string => typeof model === 'string' && compatible.includes(model))));
  };

  const backupsFor = (slot: RouteSlot): RouteCandidate[] => draft.fallbacks?.[slot] ?? [];

  const setBackups = (slot: RouteSlot, list: RouteCandidate[]) => {
    setDraft((prev) => {
      const fallbacks = { ...(prev.fallbacks ?? {}) };
      if (list.length === 0) delete fallbacks[slot];
      else fallbacks[slot] = list;
      return { ...prev, fallbacks };
    });
  };

  const addBackup = (slot: RouteSlot, primaryModel: string) => {
    const existing = backupsFor(slot);
    if (existing.length >= 3) return;
    const used = new Set([primaryModel, ...existing.map((b) => b.model)]);
    const preferred = BACKUP_PREFERENCES[slot].find(
      (candidate) => draft.allowedModels.includes(candidate.model) && !used.has(candidate.model),
    );
    if (preferred) {
      setBackups(slot, [...existing, { provider: preferred.provider, model: preferred.model }]);
      return;
    }
    for (const provider of ['alibaba', 'gemini'] as const) {
      const fresh = modelOptions(provider, slot).find((model) => !used.has(model));
      if (fresh) {
        setBackups(slot, [...existing, { provider, model: fresh }]);
        return;
      }
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="max-w-2xl space-y-5 rounded-lg border border-slate-200 bg-white p-6"
    >
      <div>
        <h2 className="text-base font-semibold text-slate-900">Models & Routing</h2>
        <p className="text-xs text-slate-500">
          Config version {config.version} · Last updated {formatDateTime(config.updatedAt)}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-slate-700">Alibaba Base URL</label>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('provider:alibaba', 'alibaba')}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingKey === 'provider:alibaba' ? 'Testing…' : 'Test Alibaba'}
            </button>
          </div>
          <input
            type="url"
            required
            value={draft.alibabaBaseUrl}
            onChange={(e) => setDraft((prev) => ({ ...prev, alibabaBaseUrl: e.target.value }))}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          {renderTestStatus('provider:alibaba')}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-slate-700">Google Gemini Base URL</label>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('provider:gemini', 'gemini')}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingKey === 'provider:gemini' ? 'Testing…' : 'Test Gemini'}
            </button>
          </div>
          <input
            type="url"
            required
            value={draft.geminiBaseUrl}
            onChange={(e) => setDraft((prev) => ({ ...prev, geminiBaseUrl: e.target.value }))}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          {renderTestStatus('provider:gemini')}
        </div>
      </div>

      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
        <strong>Provider keys:</strong> API keys stay server-side in Amplify secrets. This page controls routing and models, but never stores provider secrets in DynamoDB or sends them to the Electron client.
      </div>

      <div className="grid grid-cols-1 gap-4 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-medium text-slate-700">Gemini Thinking Budget (non-Pro)</label>
          <select
            value={draft.geminiThinkingBudget ?? 0}
            onChange={(e) => setDraft((prev) => ({ ...prev, geminiThinkingBudget: Number(e.target.value) }))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value={0}>0 — Off (fastest, avoids 30s timeout)</option>
            <option value={1024}>1024 — Light thinking</option>
            <option value={4096}>4096 — Balanced thinking</option>
            <option value={-1}>-1 — Dynamic (Gemini default)</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700">Add Model to Allowlist</label>
          <div className="mt-1 flex gap-2">
            <input
              type="text"
              placeholder="e.g. gemini-3.5-flash or wan2.8-image"
              value={newModel}
              onChange={(e) => setNewModel(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = newModel.trim();
                if (!trimmed) return;
                setDraft((prev) => ({
                  ...prev,
                  allowedModels: prev.allowedModels.includes(trimmed)
                    ? prev.allowedModels
                    : [...prev.allowedModels, trimmed],
                }));
                setNewModel('');
              }}
              className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            >
              + Add
            </button>
          </div>
        </div>
        <div className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {draft.allowedModels.map((model) => {
              const inUse =
                ROUTING_TASKS.some(({ modelKey }) => draft[modelKey] === model) ||
                Object.values(draft.fallbacks ?? {}).some((list) => list?.some((b) => b.model === model));
              return (
                <span
                  key={model}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-700"
                >
                  {model}
                  {!inUse && (
                    <button
                      type="button"
                      title="Remove from allowlist"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          allowedModels: prev.allowedModels.filter((m) => m !== model),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {ROUTING_TASKS.map(({ providerKey, modelKey, slot, label }) => {
          const provider = draft[providerKey];
          const current = draft[modelKey];
          const options = modelOptions(provider, slot, current);
          const backups = backupsFor(slot);
          return (
            <div key={modelKey} className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[170px_130px_1fr_auto] sm:items-center">
                <label className="text-xs font-medium text-slate-700">{label}</label>
                <select
                  value={provider}
                  onChange={(e) => {
                    const nextProvider = e.target.value as 'alibaba' | 'gemini';
                    setDraft((prev) => {
                      const compatible = modelsForSlot(nextProvider, slot, prev.allowedModels);
                      return {
                        ...prev,
                        [providerKey]: nextProvider,
                        [modelKey]: compatible.includes(prev[modelKey]) ? prev[modelKey] : (compatible[0] ?? prev[modelKey]),
                      };
                    });
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="gemini" disabled={modelsForSlot('gemini', slot, draft.allowedModels).length === 0}>Google Gemini</option>
                  <option value="alibaba" disabled={modelsForSlot('alibaba', slot, draft.allowedModels).length === 0}>Alibaba</option>
                </select>
                <select
                  value={current}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [modelKey]: e.target.value }))}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {options.map((model) => <option key={model} value={model}>{model}</option>)}
                </select>
                <button
                  type="button"
                  disabled={testingKey !== null}
                  onClick={() => void runTest(`slot:${slot}`, provider, current)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {testingKey === `slot:${slot}` ? 'Testing…' : 'Test'}
                </button>
              </div>
              {testResults[`slot:${slot}`] && (
                <div className="sm:pl-[170px]">{renderTestStatus(`slot:${slot}`)}</div>
              )}
              <div className="space-y-2 sm:pl-[180px]">
                {backups.map((backup, index) => (
                  <div key={`${slot}-backup-${index}`} className="flex flex-wrap items-center gap-2">
                    <span className="w-16 text-[11px] font-medium uppercase tracking-wide text-slate-400">Backup {index + 1}</span>
                    <select
                      value={backup.provider}
                      onChange={(e) => {
                        const nextProvider = e.target.value as 'alibaba' | 'gemini';
                        const nextOptions = modelOptions(nextProvider, slot, backup.model);
                        const nextModel = nextOptions.includes(backup.model) ? backup.model : (nextOptions[0] ?? backup.model);
                        setBackups(slot, backups.map((b, i) => (i === index ? { provider: nextProvider, model: nextModel } : b)));
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      <option value="gemini" disabled={modelsForSlot('gemini', slot, draft.allowedModels).length === 0}>Google Gemini</option>
                      <option value="alibaba" disabled={modelsForSlot('alibaba', slot, draft.allowedModels).length === 0}>Alibaba</option>
                    </select>
                    <select
                      value={backup.model}
                      onChange={(e) => setBackups(slot, backups.map((b, i) => (i === index ? { ...b, model: e.target.value } : b)))}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {modelOptions(backup.provider, slot, backup.model).map((model) => <option key={model} value={model}>{model}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={() => setBackups(slot, backups.filter((_, i) => i !== index))}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={backups.length >= 3}
                    onClick={() => addBackup(slot, current)}
                    className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    + Add backup
                  </button>
                  <span className="text-[11px] text-slate-400">Used only when the primary route fails (up to 3).</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Routing'}
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 4: Built-in Skills & Kitab/Sunnah Pack                                 */
/* -------------------------------------------------------------------------- */

function SkillsAndPackTab({
  config,
  onConfigUpdated,
  onError,
  onNotice,
}: {
  config: ServerConfig;
  onConfigUpdated: (cfg: ServerConfig) => void;
  onError: (msg: string | null) => void;
  onNotice: (msg: string) => void;
}) {
  const [skillsDraft, setSkillsDraft] = useState<BuiltinSkillConfig[]>(
    config.builtinSkills,
  );
  const [refsDraft, setRefsDraft] = useState<VerifiedReferenceEntry[]>(
    config.verifiedReferences,
  );
  const [savingSkills, setSavingSkills] = useState(false);
  const [savingRefs, setSavingRefs] = useState(false);
  const [expandedSkillId, setExpandedSkillId] = useState<string | null>(null);

  const [showAddRef, setShowAddRef] = useState(false);
  const [newCategory, setNewCategory] = useState<'dua' | 'hadith'>('dua');
  const [newTitleAr, setNewTitleAr] = useState('');
  const [newTitleEn, setNewTitleEn] = useState('');
  const [newArabic, setNewArabic] = useState('');
  const [newEnglish, setNewEnglish] = useState('');
  const [newSource, setNewSource] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newAgeBands, setNewAgeBands] = useState<AgeBand[]>(['early', 'middle']);

  useEffect(() => {
    setSkillsDraft(config.builtinSkills);
  }, [config.builtinSkills]);

  useEffect(() => {
    setRefsDraft(config.verifiedReferences);
  }, [config.verifiedReferences]);

  const updateSkill = (id: string, patch: Partial<BuiltinSkillConfig>) => {
    setSkillsDraft((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  };

  const updateRef = (id: string, patch: Partial<VerifiedReferenceEntry>) => {
    setRefsDraft((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  };

  const handleSaveSkills = async () => {
    setSavingSkills(true);
    onError(null);
    try {
      const res = await updateAdminConfig({ builtinSkills: skillsDraft });
      onConfigUpdated(res.config);
      onNotice('Built-in skills saved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save built-in skills');
    } finally {
      setSavingSkills(false);
    }
  };

  const handleSaveRefs = async () => {
    setSavingRefs(true);
    onError(null);
    try {
      const res = await updateAdminConfig({ verifiedReferences: refsDraft });
      onConfigUpdated(res.config);
      onNotice('Verified references saved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save references');
    } finally {
      setSavingRefs(false);
    }
  };

  const handleAddReference = (e: React.FormEvent) => {
    e.preventDefault();
    const entry: VerifiedReferenceEntry = {
      id: `ref_${Date.now()}`,
      category: newCategory,
      titleAr: newTitleAr.trim(),
      titleEn: newTitleEn.trim(),
      arabic: newArabic.trim(),
      english: newEnglish.trim(),
      source: newSource.trim(),
      tags: newTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      ageBands: newAgeBands,
      enabled: true,
    };
    setRefsDraft((prev) => [entry, ...prev]);
    setNewTitleAr('');
    setNewTitleEn('');
    setNewArabic('');
    setNewEnglish('');
    setNewSource('');
    setNewTags('');
    setNewAgeBands(['early', 'middle']);
    setShowAddRef(false);
    onNotice('Added entry to draft. Click "Save References" to publish.');
  };

  const expandedSkill = skillsDraft.find((s) => s.id === expandedSkillId) ?? null;

  return (
    <div className="space-y-10">
      {/* Built-in Skills */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Built-in Skills</h2>
            <p className="text-xs text-slate-500">
              Toggle or edit server-managed storytelling skills.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSaveSkills()}
            disabled={savingSkills}
            className="rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {savingSkills ? 'Saving…' : 'Save Built-in Skills'}
          </button>
        </div>

        <div className="rounded-md border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-950">
          <strong>Authoring tip (agentskills.io):</strong> Use a specific{' '}
          <strong>what + when</strong> description so the skill triggers accurately, keep
          the body concise and imperative, include concrete examples or boundaries, and
          omit generic storytelling advice to keep context lean.
        </div>

        <div className="space-y-4">
          {skillsDraft.map((skill) => (
            <div
              key={skill.id}
              className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-xs text-slate-400">{skill.id}</span>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={skill.enabled}
                    onChange={(e) =>
                      updateSkill(skill.id, { enabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Enabled
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Name
                  </label>
                  <input
                    type="text"
                    value={skill.name}
                    onChange={(e) => updateSkill(skill.id, { name: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Description
                  </label>
                  <input
                    type="text"
                    value={skill.description}
                    onChange={(e) =>
                      updateSkill(skill.id, { description: e.target.value })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Body / Prompt Instruction
                  </label>
                  <button
                    type="button"
                    onClick={() => setExpandedSkillId(skill.id)}
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Expand / Modal Editor
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={skill.body}
                  onChange={(e) => updateSkill(skill.id, { body: e.target.value })}
                  className="mt-1 min-h-[180px] w-full resize-y rounded border border-slate-300 px-3 py-2 text-sm leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap gap-6 text-xs text-slate-700">
                <div className="flex items-center gap-2">
                  <span className="font-medium">Applies to:</span>
                  {SKILL_SCOPES.map((scope) => (
                    <label key={scope} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={skill.appliesTo.includes(scope)}
                        onChange={() =>
                          updateSkill(skill.id, {
                            appliesTo: toggleArrayItem(skill.appliesTo, scope),
                          })
                        }
                      />
                      {scope}
                    </label>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-medium">Languages:</span>
                  {BOOK_LANGUAGES.map((lang) => (
                    <label key={lang} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={skill.languages.includes(lang)}
                        onChange={() =>
                          updateSkill(skill.id, {
                            languages: toggleArrayItem(skill.languages, lang),
                          })
                        }
                      />
                      {lang}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Verified References (Kitab & Sunnah Pack) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Kitab & Sunnah Pack (Duas & Hadiths)
            </h2>
            <p className="text-xs text-slate-500">
              Verified Arabic & English references ({refsDraft.length} entries).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddRef((v) => !v)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {showAddRef ? 'Cancel Add' : 'Add Entry'}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveRefs()}
              disabled={savingRefs}
              className="rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {savingRefs ? 'Saving…' : 'Save References'}
            </button>
          </div>
        </div>

        {showAddRef && (
          <form
            onSubmit={handleAddReference}
            className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/40 p-4"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              New Verified Reference
            </h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Category
                </label>
                <select
                  value={newCategory}
                  onChange={(e) =>
                    setNewCategory(e.target.value as 'dua' | 'hadith')
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="dua">dua</option>
                  <option value="hadith">hadith</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Title (English)
                </label>
                <input
                  type="text"
                  required
                  value={newTitleEn}
                  onChange={(e) => setNewTitleEn(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Title (Arabic)
                </label>
                <input
                  type="text"
                  dir="rtl"
                  required
                  value={newTitleAr}
                  onChange={(e) => setNewTitleAr(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Arabic Text (with tashkeel)
              </label>
              <textarea
                rows={2}
                dir="rtl"
                required
                value={newArabic}
                onChange={(e) => setNewArabic(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                English Translation
              </label>
              <textarea
                rows={2}
                required
                value={newEnglish}
                onChange={(e) => setNewEnglish(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Source
                </label>
                <input
                  type="text"
                  required
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value)}
                  placeholder="e.g. رواه البخاري"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="kindness, morning, gratitude"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <span className="font-medium">Age Bands:</span>
                {AGE_BANDS.map((band) => (
                  <label key={band} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={newAgeBands.includes(band)}
                      onChange={() =>
                        setNewAgeBands((prev) => toggleArrayItem(prev, band))
                      }
                    />
                    {band}
                  </label>
                ))}
              </div>

              <button
                type="submit"
                className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
              >
                Add to List
              </button>
            </div>
          </form>
        )}

        <div className="space-y-4">
          {refsDraft.map((ref) => (
            <div
              key={ref.id}
              className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <select
                    value={ref.category}
                    onChange={(e) =>
                      updateRef(ref.id, {
                        category: e.target.value as 'dua' | 'hadith',
                      })
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                  >
                    <option value="dua">dua</option>
                    <option value="hadith">hadith</option>
                  </select>
                  <span className="font-mono text-xs text-slate-400">{ref.id}</span>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={ref.enabled}
                    onChange={(e) =>
                      updateRef(ref.id, { enabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Enabled
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Title (English)
                  </label>
                  <input
                    type="text"
                    value={ref.titleEn}
                    onChange={(e) => updateRef(ref.id, { titleEn: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Title (Arabic)
                  </label>
                  <input
                    type="text"
                    dir="rtl"
                    value={ref.titleAr}
                    onChange={(e) => updateRef(ref.id, { titleAr: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Arabic Text
                </label>
                <textarea
                  rows={2}
                  dir="rtl"
                  value={ref.arabic}
                  onChange={(e) => updateRef(ref.id, { arabic: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  English Translation
                </label>
                <textarea
                  rows={2}
                  value={ref.english}
                  onChange={(e) => updateRef(ref.id, { english: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Source
                  </label>
                  <input
                    type="text"
                    value={ref.source}
                    onChange={(e) => updateRef(ref.id, { source: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Tags (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={ref.tags.join(', ')}
                    onChange={(e) =>
                      updateRef(ref.id, {
                        tags: e.target.value
                          .split(',')
                          .map((t) => t.trim())
                          .filter(Boolean),
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <span className="font-medium">Age Bands:</span>
                {AGE_BANDS.map((band) => (
                  <label key={band} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={ref.ageBands.includes(band)}
                      onChange={() =>
                        updateRef(ref.id, {
                          ageBands: toggleArrayItem(ref.ageBands, band),
                        })
                      }
                    />
                    {band}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {expandedSkill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex w-full max-w-3xl flex-col gap-4 rounded-lg bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {expandedSkill.name || 'Edit Built-in Skill'}
                </h3>
                <p className="font-mono text-xs text-slate-400">
                  {expandedSkill.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedSkillId(null)}
                className="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>

            <textarea
              rows={18}
              value={expandedSkill.body}
              onChange={(e) =>
                updateSkill(expandedSkill.id, { body: e.target.value })
              }
              className="min-h-[360px] w-full resize-y rounded-md border border-slate-300 px-3 py-2 font-mono text-sm leading-relaxed"
            />

            <div className="flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                Changes update your draft. Click &ldquo;Save Built-in Skills&rdquo; to
                publish.
              </span>
              <button
                type="button"
                onClick={() => setExpandedSkillId(null)}
                className="rounded-md bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
