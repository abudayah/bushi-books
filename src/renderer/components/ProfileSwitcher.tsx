import { useState } from 'react';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { Modal } from './Modal';
import { ProfileForm, type ProfileDraft } from './ProfileForm';

export function ProfileSwitcher() {
  const { profiles, activeProfile, setActiveProfile, refreshProfiles, notify } = useApp();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const create = async (draft: ProfileDraft) => {
    setBusy(true);
    try {
      const profile = await api.invoke('profiles:create', draft);
      await refreshProfiles();
      await setActiveProfile(profile.id);
      setCreating(false);
      notify(t('profile.toastWelcome', { name: profile.name }), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const save = async (draft: ProfileDraft) => {
    if (!activeProfile) return;
    setBusy(true);
    try {
      await api.invoke('profiles:update', { id: activeProfile.id, ...draft });
      await refreshProfiles();
      setEditing(false);
      notify(t('profile.toastUpdated'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const removeActive = async () => {
    if (!activeProfile) return;
    setBusy(true);
    try {
      await api.invoke('profiles:remove', { id: activeProfile.id });
      await refreshProfiles();
      setEditing(false);
      notify(t('profile.toastRemoved'), 'info');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="relative">
        <button className="btn btn-ghost px-3 py-1.5 text-sm" onClick={() => setOpen((value) => !value)}>
          <span className="text-xl">{activeProfile?.avatar ?? '🌙'}</span>
          <span className="max-w-32 truncate">{activeProfile?.name ?? t('profile.chooseReader')}</span>
          <span className="text-xs text-ink-muted">▾</span>
        </button>

        {open ? (
          <>
            <button
              className="fixed inset-0 z-30 cursor-default"
              onClick={() => setOpen(false)}
              aria-label={t('profile.closeMenu')}
            />
            <div className="card absolute end-0 z-40 mt-2 w-72 p-2">
              <p className="px-3 py-2 text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                {t('profile.readersHeading')}
              </p>
              <div className="max-h-64 overflow-y-auto">
                {profiles.map((profile) => (
                  <button
                    key={profile.id}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start transition hover:bg-subtle ${
                      profile.id === activeProfile?.id ? 'bg-subtle' : ''
                    }`}
                    onClick={() => {
                      void setActiveProfile(profile.id);
                      setOpen(false);
                    }}
                  >
                    <span className="text-2xl">{profile.avatar}</span>
                    <span className="flex-1">
                      <span className="block text-sm font-bold text-ink">{profile.name}</span>
                      <span className="block text-xs text-ink-muted">{t('profile.ageLabel', { age: profile.age })}</span>
                    </span>
                    {profile.id === activeProfile?.id ? <span className="text-purple-dark">✓</span> : null}
                  </button>
                ))}
              </div>
              <div className="mt-2 space-y-1 border-t-2 border-subtle pt-2">
                <button
                  className="w-full rounded-xl px-3 py-2 text-start text-sm font-bold text-purple-dark hover:bg-subtle"
                  onClick={() => {
                    setCreating(true);
                    setOpen(false);
                  }}
                >
                  {t('profile.newReader')}
                </button>
                {activeProfile ? (
                  <button
                    className="w-full rounded-xl px-3 py-2 text-start text-sm font-semibold text-ink-muted hover:bg-subtle"
                    onClick={() => {
                      setEditing(true);
                      setOpen(false);
                    }}
                  >
                    {t('profile.editReader', { name: activeProfile.name })}
                  </button>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </div>

      <Modal
        open={creating}
        title={t('profile.newReaderTitle')}
        subtitle={t('profile.newReaderSubtitle')}
        onClose={() => setCreating(false)}
      >
        <ProfileForm submitLabel={t('profile.createButton')} busy={busy} onSubmit={(draft) => void create(draft)} />
      </Modal>

      <Modal open={editing} title={t('profile.editReaderTitle')} onClose={() => setEditing(false)}>
        {activeProfile ? (
          <>
            <ProfileForm
              initial={{ name: activeProfile.name, age: activeProfile.age, avatar: activeProfile.avatar }}
              submitLabel={t('profile.saveChanges')}
              busy={busy}
              onSubmit={(draft) => void save(draft)}
            />
            <button
              className="btn btn-danger mt-3 w-full text-sm"
              disabled={busy}
              onClick={() => void removeActive()}
            >
              {t('profile.removeButton')}
            </button>
          </>
        ) : null}
      </Modal>
    </>
  );
}
