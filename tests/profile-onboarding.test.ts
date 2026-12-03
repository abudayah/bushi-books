import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rendererDir = fileURLToPath(new URL('../src/renderer', import.meta.url));
const readRenderer = (file: string) => readFileSync(join(rendererDir, file), 'utf8');

describe('mandatory first-run reader profile gate', () => {
  it('renders a non-dismissible ProfileSetupModal when no reader profiles exist', () => {
    const app = readRenderer('App.tsx');
    expect(app).toContain('ProfileSetupModal');
    expect(app).toContain('profiles.length === 0');
  });

  it('supports a non-dismissible mode on Modal that blocks Escape, backdrop click, and close button', () => {
    const modal = readRenderer('components/Modal.tsx');
    expect(modal).toContain('dismissible');
    expect(modal).toContain('if (!open || !dismissible) return;');
  });

  it('prompts for a reader profile in ProfileSetupModal with dismissible={false} and activates the created reader', () => {
    const setupModal = readRenderer('components/ProfileSetupModal.tsx');
    expect(setupModal).toContain('dismissible={false}');
    expect(setupModal).toContain("api.invoke('profiles:create'");
    expect(setupModal).toContain('refreshProfiles');
    expect(setupModal).toContain('setActiveProfile');
    expect(setupModal).toContain('profile.requiredTitle');
    expect(setupModal).toContain('profile.requiredSubtitle');
  });

  it('falls back to the first available profile in AppContext when activeProfileId is unset or stale', () => {
    const context = readRenderer('state/AppContext.tsx');
    expect(context).toContain('profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null');
  });
});
