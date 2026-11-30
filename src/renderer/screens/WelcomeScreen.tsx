import { useState } from 'react';
import { Library } from 'lucide-react';
import { ProfileForm, type ProfileDraft } from '../components/ProfileForm';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

export function WelcomeScreen() {
  const { refreshProfiles, setActiveProfile, notify } = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const create = async (draft: ProfileDraft) => {
    setBusy(true);
    try {
      const profile = await api.invoke('profiles:create', draft);
      await refreshProfiles();
      await setActiveProfile(profile.id);
      notify(t('welcome.toast', { name: profile.name }), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fade-in mx-auto flex max-w-md flex-col items-center gap-6 py-10 text-center">
      <img
        src="./icon.png"
        alt="Bushi"
        className="sparkle-float h-32 w-32 rounded-[2rem] border-2 border-ink shadow-ink-md"
      />
      <div>
        <h1 className="flex items-center justify-center gap-2 text-3xl font-extrabold text-ink">
          {t('welcome.greetingPrefix')} <span className="text-purple-dark">{t('app.brandSecond')}</span>
          <Library className="h-7 w-7 text-purple-dark" aria-hidden="true" />
        </h1>
        <p className="mt-2 text-ink-muted">{t('welcome.subtitle')}</p>
      </div>
      <div className="card w-full p-6 text-start">
        <ProfileForm submitLabel={t('welcome.startButton')} busy={busy} onSubmit={(draft) => void create(draft)} />
      </div>
    </div>
  );
}
