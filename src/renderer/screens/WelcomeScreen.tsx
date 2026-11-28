import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { ProfileForm, type ProfileDraft } from '../components/ProfileForm';

export function WelcomeScreen() {
  const { refreshProfiles, setActiveProfile, notify } = useApp();
  const [busy, setBusy] = useState(false);

  const create = async (draft: ProfileDraft) => {
    setBusy(true);
    try {
      const profile = await api.invoke('profiles:create', draft);
      await refreshProfiles();
      await setActiveProfile(profile.id);
      notify(`Welcome to Bushi Books, ${profile.name}!`, 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fade-in mx-auto flex max-w-md flex-col items-center gap-6 py-10 text-center">
      <img src="./icon.png" alt="Bushi" className="sparkle-float h-32 w-32 rounded-[2rem] glow-gold" />
      <div>
        <h1 className="text-3xl font-bold text-cream">
          Hi! I’m <span className="text-gold">Bushi</span> 📚
        </h1>
        <p className="mt-2 text-lav-soft/85">
          I write and illustrate brand-new storybooks just for you. Everything stays on this computer — no sign-in, no
          internet account.
        </p>
      </div>
      <div className="card w-full p-6 text-left">
        <ProfileForm submitLabel="Let’s start!" busy={busy} onSubmit={(draft) => void create(draft)} />
      </div>
    </div>
  );
}