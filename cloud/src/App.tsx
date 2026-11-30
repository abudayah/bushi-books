import { useCallback, useEffect, useMemo, useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import type {
  AgeBand,
  BookLanguage,
  BuiltinSkillConfig,
  InstallationMode,
  ModelRoutingConfig,
  ServerConfig,
  SkillScope,
  VerifiedReferenceEntry,
} from '../amplify/functions/api/core/types';
import {
  type AdminSummaryResponse,
  type CreateCodeResponse,
  type PublicInstallation,
  createActivationCode,
  fetchAdminConfig,
  fetchAdminExport,
  fetchAdminSummary,
  updateAdminConfig,
  updateInstallation,
} from './api';

type TabId = 'installations' | 'usage' | 'routing' | 'skills';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'installations', label: 'Installations & Limits' },
  { id: 'usage', label: 'Usage, Tokens & Skill Logs' },
  { id: 'routing', label: 'Models & Routing' },
  { id: 'skills', label: 'Built-in Skills & Kitab/Sunnah Pack' },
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
  const [activeTab, setActiveTab] = useState<TabId>('installations');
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
            {activeTab === 'installations' && summary && (
              <InstallationsTab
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
/* Tab 1: Installations & Limits                                              */
/* -------------------------------------------------------------------------- */

function InstallationsTab({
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
  const [creatingCode, setCreatingCode] = useState(false);
  const [createdCode, setCreatedCode] = useState<CreateCodeResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const [limitDrafts, setLimitDrafts] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleOpenModal = () => {
    setCodeMode('teacher');
    setCodeLabel('');
    setCodeLimit(20);
    setCreatedCode(null);
    setCopied(false);
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    const hadCreated = Boolean(createdCode);
    setModalOpen(false);
    setCreatedCode(null);
    setCopied(false);
    if (hadCreated) {
      void onRefresh();
    }
  };

  const handleCreateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCode(true);
    onError(null);
    try {
      const res = await createActivationCode({
        mode: codeMode,
        label: codeLabel.trim() || undefined,
        dailyBookLimit: Number(codeLimit) || 20,
      });
      setCreatedCode(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create activation code');
    } finally {
      setCreatingCode(false);
    }
  };

  const handleCopyCode = async () => {
    if (!createdCode) return;
    try {
      await navigator.clipboard.writeText(createdCode.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onError('Could not copy to clipboard. Please select and copy manually.');
    }
  };

  const patchInstallation = async (
    inst: PublicInstallation,
    patch: Parameters<typeof updateInstallation>[1],
    successMsg: string,
  ) => {
    setBusyId(inst.installationId);
    onError(null);
    try {
      await updateInstallation(inst.installationId, patch);
      onNotice(successMsg);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update installation');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex gap-4 text-sm text-slate-600">
          <span>
            Total: <strong className="text-slate-900">{summary.installations.total}</strong>
          </span>
          <span>
            Active: <strong className="text-emerald-700">{summary.installations.active}</strong>
          </span>
          <span>
            Revoked: <strong className="text-red-700">{summary.installations.revoked}</strong>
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

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-4 py-3">Label</th>
              <th className="px-4 py-3">Mode</th>
              <th className="px-4 py-3">Limits & Today’s Usage</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Active</th>
              <th className="px-4 py-3">App Version</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {summary.installations.list.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No installations activated yet. Generate an activation code to get started.
                </td>
              </tr>
            ) : (
              summary.installations.list.map((inst) => {
                const draftLimit =
                  limitDrafts[inst.installationId] ?? inst.dailyBookLimit;
                const limitChanged = draftLimit !== inst.dailyBookLimit;
                const isBusy = busyId === inst.installationId;
                const bookUsagePercent = inst.todayQuota.books.limit > 0
                  ? Math.min(100, (inst.todayQuota.books.used / inst.todayQuota.books.limit) * 100)
                  : 0;
                const secondaryUsagePercent = inst.todayQuota.secondary.limit > 0
                  ? Math.min(100, (inst.todayQuota.secondary.used / inst.todayQuota.secondary.limit) * 100)
                  : 0;

                return (
                  <tr key={inst.installationId} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">
                        {inst.label || inst.displayName || 'Unnamed'}
                      </div>
                      <div className="font-mono text-xs text-slate-400">
                        {inst.installationId}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Mode for ${inst.label || inst.installationId}`}
                        value={inst.mode}
                        disabled={isBusy}
                        onChange={(e) =>
                          void patchInstallation(
                            inst,
                            { mode: e.target.value as InstallationMode },
                            `Updated mode to ${e.target.value}.`,
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                      >
                        <option value="teacher">teacher</option>
                        <option value="family">family</option>
                      </select>
                    </td>
                    <td className="min-w-64 px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          aria-label={`Daily book limit for ${inst.label || inst.installationId}`}
                          value={draftLimit}
                          disabled={isBusy}
                          onChange={(e) =>
                            setLimitDrafts((prev) => ({
                              ...prev,
                              [inst.installationId]: Number(e.target.value),
                            }))
                          }
                          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !limitChanged}
                          onClick={() =>
                            void patchInstallation(
                              inst,
                              { dailyBookLimit: draftLimit },
                              `Saved daily limit (${draftLimit}).`,
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          Save
                        </button>
                      </div>
                      <div className="mt-2 space-y-2">
                        <div>
                          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                            <span>Books today</span>
                            <span className="tabular-nums font-medium text-slate-800">
                              {inst.todayQuota.books.used} / {inst.todayQuota.books.limit}
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Today's book quota"
                            aria-valuemin={0}
                            aria-valuemax={Math.max(1, inst.todayQuota.books.limit)}
                            aria-valuenow={Math.min(inst.todayQuota.books.used, inst.todayQuota.books.limit)}
                            className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                          >
                            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${bookUsagePercent}%` }} />
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span>Extra operations</span>
                            <span className="tabular-nums">
                              {inst.todayQuota.secondary.used} / {inst.todayQuota.secondary.limit}
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Today's extra operation quota"
                            aria-valuemin={0}
                            aria-valuemax={Math.max(1, inst.todayQuota.secondary.limit)}
                            aria-valuenow={Math.min(inst.todayQuota.secondary.used, inst.todayQuota.secondary.limit)}
                            className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                          >
                            <div className="h-full rounded-full bg-amber-500" style={{ width: `${secondaryUsagePercent}%` }} />
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          inst.revoked
                            ? 'bg-red-100 text-red-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {inst.revoked ? 'Revoked' : 'Active'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(inst.lastActiveAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {inst.appVersion || '—'}
                      {inst.os ? ` (${inst.os})` : ''}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchInstallation(
                            inst,
                            { revoked: !inst.revoked },
                            inst.revoked
                              ? 'Installation restored.'
                              : 'Installation revoked.',
                          )
                        }
                        className={`rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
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
              })
            )}
          </tbody>
        </table>
      </div>

      {summary.codes.list.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700">
            Activation Codes ({summary.codes.total})
          </h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Preview</th>
                  <th className="px-4 py-2.5">Label</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5">Daily Limit</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.codes.list.map((c) => (
                  <tr key={c.codePreview + c.createdAt}>
                    <td className="px-4 py-2 font-mono text-slate-800">
                      {c.codePreview}
                    </td>
                    <td className="px-4 py-2 text-slate-700">{c.label || '—'}</td>
                    <td className="px-4 py-2 text-slate-700">{c.mode}</td>
                    <td className="px-4 py-2 text-slate-700">{c.dailyBookLimit}</td>
                    <td className="px-4 py-2">
                      {c.revoked
                        ? 'Revoked'
                        : c.redeemedAt
                          ? `Redeemed (${formatDateTime(c.redeemedAt)})`
                          : 'Pending'}
                    </td>
                    <td className="px-4 py-2 text-slate-500">
                      {formatDateTime(c.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                    placeholder="e.g. Grade 2 Classroom Mac"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Daily Book Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={codeLimit}
                    onChange={(e) => setCodeLimit(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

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
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  Copy this activation code now. It will <strong>not</strong> be shown
                  again after you close this dialog.
                </div>

                <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
                  <code className="break-all font-mono text-sm font-semibold text-slate-900">
                    {createdCode.code}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="shrink-0 rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    {copied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                <div className="text-xs text-slate-600">
                  Mode: <strong>{createdCode.mode}</strong> · Limit:{' '}
                  <strong>{createdCode.dailyBookLimit}</strong>/day
                  {createdCode.label ? ` · Label: ${createdCode.label}` : ''}
                </div>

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
    </div>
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
                      {summary.installations.list.find((inst) => inst.installationId === u.installationId)?.label || u.installationId}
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
                    <td className="px-4 py-2 font-mono text-slate-700">{u.model}</td>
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

const ROUTING_MODEL_FIELDS: Array<{
  key: Exclude<keyof ModelRoutingConfig, 'alibabaBaseUrl' | 'allowedModels'>;
  label: string;
}> = [
  { key: 'outlineModel', label: 'Outline Model' },
  { key: 'storyModel', label: 'Story Model' },
  { key: 'coverModel', label: 'Cover Image Model' },
  { key: 'pageImageModel', label: 'Page Image Model' },
  { key: 'ttsModel', label: 'TTS Model' },
  { key: 'skillCompileModel', label: 'Skill Compile Model' },
];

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

  useEffect(() => {
    setDraft(config.routing);
  }, [config.routing]);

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

      <div>
        <label className="block text-xs font-medium text-slate-700">
          Alibaba Base URL
        </label>
        <input
          type="url"
          required
          value={draft.alibabaBaseUrl}
          onChange={(e) =>
            setDraft((prev) => ({ ...prev, alibabaBaseUrl: e.target.value }))
          }
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {ROUTING_MODEL_FIELDS.map(({ key, label }) => {
          const current = draft[key];
          const options = Array.from(
            new Set([current, ...draft.allowedModels].filter(Boolean)),
          );
          return (
            <div key={key}>
              <label className="block text-xs font-medium text-slate-700">
                {label}
              </label>
              <select
                value={current}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, [key]: e.target.value }))
                }
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {options.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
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
