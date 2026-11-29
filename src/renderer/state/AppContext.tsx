import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AppInfo, AppTheme, DailyUsage, Profile, SafeConfig, UiLanguage } from '../../shared/types';
import { api, errorMessage } from '../lib/api';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'bad';
}

interface AppState {
  ready: boolean;
  profiles: Profile[];
  activeProfileId: string | null;
  activeProfile: Profile | null;
  config: SafeConfig | null;
  info: AppInfo | null;
  usage: DailyUsage | null;
  toasts: Toast[];
  dadToken: string | null;
  setDadToken: (token: string | null) => void;
  lockDad: () => void;
  refreshProfiles: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  refreshUsage: () => Promise<void>;
  setActiveProfile: (id: string | null) => Promise<void>;
  setPreferences: (patch: { theme?: AppTheme; uiLanguage?: UiLanguage }) => Promise<void>;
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
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dadToken, setDadToken] = useState<string | null>(null);

  const lockDad = useCallback(() => {
    setDadToken((current) => {
      if (current) void api.invoke('pin:lock', { token: current });
      return null;
    });
  }, []);

  const notify = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, text, tone }]);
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

  const setActiveProfile = useCallback(
    async (id: string | null) => {
      await api.invoke('profiles:setActive', { id });
      setActiveProfileId(id);
    },
    [],
  );

  const setPreferences = useCallback(
    async (patch: { theme?: AppTheme; uiLanguage?: UiLanguage }) => {
      const updated = await api.invoke('config:setPreferences', patch);
      setConfig(updated);
    },
    [],
  );

  // Sync theme, document dir, and lang attributes whenever config updates.
  useEffect(() => {
    const theme = config?.theme ?? 'classic';
    const lang = config?.uiLanguage === 'ar' ? 'ar' : 'en';
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [config?.theme, config?.uiLanguage]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [list, active, cfg, appInfo, today] = await Promise.all([
          api.invoke('profiles:list'),
          api.invoke('profiles:active'),
          api.invoke('config:get'),
          api.invoke('app:info'),
          api.invoke('usage:today'),
        ]);
        if (!alive) return;
        setProfiles(list);
        setActiveProfileId(active);
        setConfig(cfg);
        setInfo(appInfo);
        setUsage(today);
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
      activeProfileId,
      activeProfile: profiles.find((p) => p.id === activeProfileId) ?? null,
      config,
      info,
      usage,
      toasts,
      dadToken,
      setDadToken,
      lockDad,
      refreshProfiles,
      refreshConfig,
      refreshUsage,
      setActiveProfile,
      setPreferences,
      notify,
      dismiss,
    }),
    [
      ready,
      profiles,
      activeProfileId,
      config,
      info,
      usage,
      toasts,
      dadToken,
      lockDad,
      refreshProfiles,
      refreshConfig,
      refreshUsage,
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