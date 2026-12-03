import { useState } from 'react';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { Modal } from './Modal';
import { ProfileForm, type ProfileDraft } from './ProfileForm';

interface Props {
  open: boolean;
}

export function ProfileSetupModal({ open }: Props) {
  const { refreshProfiles, setActiveProfile, notify } = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const create = async (draft: ProfileDraft) => {
    setBusy(true);
    try {
      const profile = await api.invoke('profiles:create', draft);
      await refreshProfiles();
      await setActiveProfile(profile.id);
      notify(t('profile.toastWelcome', { name: profile.name }), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      dismissible={false}
      title={t('profile.requiredTitle')}
      subtitle={t('profile.requiredSubtitle')}
    >
      <ProfileForm submitLabel={t('profile.createButton')} busy={busy} onSubmit={(draft) => void create(draft)} />
    </Modal>
  );
}
