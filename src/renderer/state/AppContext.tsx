import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  canPerform,
  NO_AI_CAPABILITIES,
  parseAccessDenied,
  type AccessDenialReason,
  type AccessState,
  type AiCapabilities,
  type AiOperation,
} from '../../shared/access';
import { formatErrorForUser } from '../../shared/errors';
import { DEFAULT_THEME, resolveColorMode } from '../../shared/themes';
import type {
  AppInfo,
  AppTheme,
  ColorMode,
  ResolvedColorMode,
  CloudCachedConfigSummary,
  CloudStatus,
  DailyUsage,
  Profile,
  SafeConfig,
  TtsSpeed,
  TtsVoice,
  UiLanguage,
} from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { translate } from '../i18n/core';

/** Pre-unification installs stored a workspace choice; it no longer means anything. */
const LEGACY_MODE_STORAGE_KEY = 'bushi-mode';

function clearLegacyMode(): void {
  try {
    window.localStorage.removeItem(LEGACY_MODE_STORAGE_KEY);
  } catch {
    /* Restricted storage: nothing to migrate. */
  }
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'bad';
}

export interface AiPrompt {
  operation: AiOperation;
  reason: AccessDenialReason;
}

interface AppState {
  ready: boolean;
  profiles: Profile[];
  activeProfileId: string | null;
  activeProfile: Profile | null;
  config: SafeConfig | null;
  info: AppInfo | null;
  usage: DailyUsage | null;
  cloudStatus: CloudStatus | null;
  cloudConfig: CloudCachedConfigSummary | null;
  accessState: AccessState;
  capabilities: AiCapabilities;
  online: boolean;
  colorMode: ColorMode;
  resolvedColorMode: ResolvedColorMode;
  /** Accent theme of the active reader, falling back to the app default. */
  effectiveTheme: AppTheme;
  displayName: string | null;
  aiPrompt: AiPrompt | null;
  /** Gate for every AI action: true means proceed, false means a prompt was shown. */
  requestAi: (operation: AiOperation) => boolean;
  /** Routes a main-process denial to the same notice; true when the error was an access denial. */
  reportAiError: (operation: AiOperation, error: unknown) => boolean;
  dismissAiPrompt: () => void;
  toasts: Toast[];
  dadToken: string | null;
  setDadToken: (token: string | null) => void;
  lockDad: () => void;
  refreshProfiles: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  refreshUsage: () => Promise<void>;
  refreshCloudStatus: () => Promise<CloudStatus | null>;
  refreshCloudConfig: () => Promise<void>;
  setActiveProfile: (id: string | null) => Promise<void>;
  setPreferences: (patch: {
    theme?: AppTheme;
    colorMode?: ColorMode;
    uiLanguage?: UiLanguage;
    reading?: { voice?: TtsVoice; speed?: TtsSpeed };
  }) => Promise<void>;
  notify: (text: string, tone?: Toast['tone']) => void;
  dismiss: (id: number) => void;
}

const Context = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [config, setConfig] = useState<SafeConfig | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [usage, setUsage] = useState<DailyUsage | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null);
  const [cloudConfig, setCloudConfig] = useState<CloudCachedConfigSummary | null>(null);
  const [aiPrompt, setAiPrompt] = useState<AiPrompt | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dadToken, setDadToken] = useState<string | null>(null);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const lockDad = useCallback(() => {
    setDadToken((current) => {
      if (current) void api.invoke('pin:lock', { token: current });
      return null;
    });
  }, []);

  const errorDisplayRef = useRef<{ developerMode: boolean; lang: UiLanguage }>({
    developerMode: false,
    lang: 'en',
  });
  errorDisplayRef.current = {
    developerMode: cloudStatus?.capabilities.developerModeEnabled === true,
    lang: config?.uiLanguage === 'ar' ? 'ar' : 'en',
  };

  const notify = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    const { developerMode, lang } = errorDisplayRef.current;
    const displayText =
      tone === 'bad'
        ? formatErrorForUser(text, { developerMode, translate: (key) => translate(lang, key) })
        : text;
    setToasts((current) => [...current, { id, text: displayText, tone }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 5200);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const refreshProfiles = useCallback(async () => {
    const [list, active] = await Promise.all([api.invoke('profiles:list'), api.invoke('profiles:active')]);
    setProfiles(list);
    setActiveProfileId(active);
  }, []);

  const refreshConfig = useCallback(async () => {
    setConfig(await api.invoke('config:get'));
  }, []);

  const refreshUsage = useCallback(async () => {
    setUsage(await api.invoke('usage:today'));
  }, []);

  const refreshCloudStatus = useCallback(async (): Promise<CloudStatus | null> => {
    try {
      const status = await api.invoke('cloud:getStatus');
      setCloudStatus(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  const refreshCloudConfig = useCallback(async () => {
    try {
      setCloudConfig(await api.invoke('cloud:getCachedConfig'));
    } catch {
      /* Keep the last known summary when the cache cannot be read. */
    }
  }, []);

  const accessState: AccessState = cloudStatus?.accessState ?? 'read-only';
  const capabilities = cloudStatus?.capabilities ?? NO_AI_CAPABILITIES;
  // Until the first status arrives, assume online so a slow IPC read never shows an offline notice.
  const online = cloudStatus?.online ?? true;

  const requestAi = useCallback(
    (operation: AiOperation): boolean => {
      const reason: AccessDenialReason | null =
        accessState !== 'activated'
          ? cloudStatus?.revoked
            ? 'revoked'
            : 'activation-required'
          : operation !== 'readAloud' && !online
            ? 'offline'
            : !canPerform(capabilities, operation)
              ? 'capability-disabled'
              : null;
      if (!reason) return true;
      setAiPrompt({ operation, reason });
      return false;
    },
    [accessState, cloudStatus?.revoked, online, capabilities],
  );

  const dismissAiPrompt = useCallback(() => setAiPrompt(null), []);

  const reportAiError = useCallback((operation: AiOperation, error: unknown): boolean => {
    const reason = parseAccessDenied(error instanceof Error ? error.message : error);
    if (!reason) return false;
    setAiPrompt({ operation, reason });
    return true;
  }, []);

  const setActiveProfile = useCallback(
    async (id: string | null) => {
      await api.invoke('profiles:setActive', { id });
      setActiveProfileId(id);
    },
    [],
  );

  const setPreferences = useCallback(
    async (patch: { theme?: AppTheme; colorMode?: ColorMode; uiLanguage?: UiLanguage; reading?: { voice?: TtsVoice; speed?: TtsSpeed } }) => {
      const updated = await api.invoke('config:setPreferences', patch);
      setConfig(updated);
      // A theme chosen in Settings belongs to the active reader; the app default is the fallback.
      const targetProfileId = profiles.find((p) => p.id === activeProfileId)?.id ?? profiles[0]?.id ?? null;
      if (patch.theme && targetProfileId) {
        await api.invoke('profiles:update', { id: targetProfileId, theme: patch.theme });
        await refreshProfiles();
      }
    },
    [profiles, activeProfileId, refreshProfiles],
  );

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;
  const resolvedActiveProfileId = activeProfile?.id ?? null;
  const effectiveTheme = activeProfile?.theme ?? config?.theme ?? DEFAULT_THEME;
  const colorMode = config?.colorMode ?? 'system';
  const resolvedColorMode = resolveColorMode(colorMode, systemDark);

  // Sync theme, colour mode, document dir, and lang attributes whenever preferences change.
  useEffect(() => {
    const lang = config?.uiLanguage === 'ar' ? 'ar' : 'en';
    document.documentElement.dataset.theme = effectiveTheme;
    document.documentElement.dataset.colorMode = resolvedColorMode;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [effectiveTheme, resolvedColorMode, config?.uiLanguage]);

  // Main pushes fresh cloud status after every auto-sync; keep quota/config summary in step.
  useEffect(
    () =>
      api.onCloudStatus((status) => {
        setCloudStatus(status);
        void refreshCloudConfig();
        void refreshUsage();
      }),
    [refreshCloudConfig, refreshUsage],
  );

  // Backstop refresh when the window regains focus (main throttles the actual network sync).
  useEffect(() => {
    const onFocus = () => {
      void refreshCloudStatus();
      void refreshCloudConfig();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshCloudStatus, refreshCloudConfig]);

  useEffect(() => {
    let alive = true;
    clearLegacyMode();
    void (async () => {
      try {
        const [list, active, cfg, appInfo, today, cloud, cachedCloud] = await Promise.all([
          api.invoke('profiles:list'),
          api.invoke('profiles:active'),
          api.invoke('config:get'),
          api.invoke('app:info'),
          api.invoke('usage:today'),
          api.invoke('cloud:getStatus').catch(() => null),
          api.invoke('cloud:getCachedConfig').catch(() => null),
        ]);
        if (!alive) return;
        setProfiles(list);
        setActiveProfileId(active);
        setConfig(cfg);
        setInfo(appInfo);
        setUsage(today);
        setCloudStatus(cloud);
        setCloudConfig(cachedCloud);
      } catch (error) {
        notify(errorMessage(error), 'bad');
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [notify]);

  const value = useMemo<AppState>(
    () => ({
      ready,
      profiles,
      activeProfileId: resolvedActiveProfileId,
      activeProfile,
      config,
      info,
      usage,
      cloudStatus,
      cloudConfig,
      accessState,
      capabilities,
      online,
      colorMode,
      resolvedColorMode,
      effectiveTheme,
      displayName: cloudStatus?.displayName ?? null,
      aiPrompt,
      requestAi,
      reportAiError,
      dismissAiPrompt,
      toasts,
      dadToken,
      setDadToken,
      lockDad,
      refreshProfiles,
      refreshConfig,
      refreshUsage,
      refreshCloudStatus,
      refreshCloudConfig,
      setActiveProfile,
      setPreferences,
      notify,
      dismiss,
    }),
    [
      ready,
      profiles,
      resolvedActiveProfileId,
      activeProfile,
      config,
      info,
      usage,
      cloudStatus,
      cloudConfig,
      accessState,
      capabilities,
      online,
      colorMode,
      resolvedColorMode,
      effectiveTheme,
      aiPrompt,
      requestAi,
      reportAiError,
      dismissAiPrompt,
      toasts,
      dadToken,
      lockDad,
      refreshProfiles,
      refreshConfig,
      refreshUsage,
      refreshCloudStatus,
      refreshCloudConfig,
      setActiveProfile,
      setPreferences,
      notify,
      dismiss,
    ],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp(): AppState {
  const value = useContext(Context);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}