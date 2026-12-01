import { useState } from 'react';
import { ArrowLeft, BookOpen, Download, KeyRound, Palette, Shield, Wrench, type LucideIcon } from 'lucide-react';
import { useI18n, type TranslationKey } from '../i18n';
import { useApp } from '../state/AppContext';
import { AppearanceTab } from './settings/AppearanceTab';
import { LimitsTab } from './settings/LimitsTab';
import { ReadingTab } from './settings/ReadingTab';
import { RuntimeTab } from './settings/RuntimeTab';
import { UpdatesTab } from './settings/UpdatesTab';

interface Props {
  onBack: () => void;
  onOpenActivation?: () => void;
}

const TABS = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: Palette },
  { id: 'limits', labelKey: 'settings.tab.limits', icon: Shield },
  { id: 'reading', labelKey: 'settings.tab.reading', icon: BookOpen },
  { id: 'updates', labelKey: 'settings.tab.updates', icon: Download },
] as const satisfies readonly { id: string; labelKey: TranslationKey; icon: LucideIcon }[];

type TabId = (typeof TABS)[number]['id'] | 'developer';

export function DadSettings({ onBack, onOpenActivation }: Props) {
  const { config, accessState, capabilities, displayName } = useApp();
  const { t } = useI18n();
  const [tab, setTab] = useState<TabId>('appearance');

  if (!config) return <div className="card h-64 animate-pulse opacity-40" />;

  // Developer Mode is a server-granted entitlement; a stale persisted tab id must not reveal it.
  const developerEnabled = capabilities.developerModeEnabled;
  const activeTab: TabId = tab === 'developer' && !developerEnabled ? 'appearance' : tab;

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost flex items-center gap-2" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('settings.books')}
        </button>
        <h1 className="flex-1 text-xl font-extrabold text-ink">{t('settings.title')}</h1>
        {onOpenActivation ? (
          <button type="button" className="btn btn-ghost flex items-center gap-2 text-xs" onClick={onOpenActivation}>
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {accessState === 'activated' ? t('settings.activateCodeButton') : t('accessPrompt.activate')}
          </button>
        ) : null}
      </div>

      {displayName ? (
        <p className="text-xs font-semibold text-ink-muted">{t('home.welcomeBack', { name: displayName })}</p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {TABS.map((option) => (
          <button
            key={option.id}
            onClick={() => setTab(option.id)}
            className={`btn flex items-center gap-2 ${activeTab === option.id ? 'btn-primary' : 'btn-ghost'}`}
          >
            <option.icon className="h-4 w-4" aria-hidden="true" />
            {t(option.labelKey)}
          </button>
        ))}
        {developerEnabled ? (
          <button
            onClick={() => setTab('developer')}
            className={`btn flex items-center gap-2 ${activeTab === 'developer' ? 'btn-primary' : 'btn-ghost'}`}
          >
            <Wrench className="h-4 w-4" aria-hidden="true" />
            {t('settings.tab.developer')}
          </button>
        ) : null}
      </div>

      <div className="card p-6">
        {activeTab === 'appearance' ? (
          <AppearanceTab />
        ) : activeTab === 'limits' ? (
          <LimitsTab />
        ) : activeTab === 'reading' ? (
          <ReadingTab />
        ) : activeTab === 'updates' ? (
          <UpdatesTab />
        ) : (
          <RuntimeTab />
        )}
      </div>
    </div>
  );
}