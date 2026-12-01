import { join } from 'node:path';
import { AVATARS, type AppTheme, type Profile } from '../../shared/types';
import { normalizeTheme } from '../../shared/themes';
import { clampAge } from '../../shared/limits';
import { newId, readJson, writeJson } from './json';

const MAX_NAME = 40;
export const PROFILES_SCHEMA_VERSION = 1;

interface ProfilesFile {
  schemaVersion: number;
  profiles: Profile[];
}

function cleanName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '';
  if (!name) throw new Error('Please give the profile a name.');
  return name;
}

function cleanAvatar(value: unknown): string {
  const avatar = typeof value === 'string' ? value.trim() : '';
  if (!avatar) return AVATARS[0];
  return [...avatar].slice(0, 2).join('');
}

export class ProfileStore {
  private cache: Profile[] | null = null;

  constructor(private readonly root: string) {}

  get file(): string {
    return join(this.root, 'profiles.json');
  }

  list(): Profile[] {
    if (this.cache) return this.cache;
    const stored = readJson<unknown>(this.file, null);
    const rawList = Array.isArray(stored)
      ? stored
      : stored && typeof stored === 'object' && Array.isArray((stored as Partial<ProfilesFile>).profiles)
        ? (stored as Partial<ProfilesFile>).profiles!
        : [];
    const hadCurrentSchema =
      !Array.isArray(stored) &&
      Boolean(stored && typeof stored === 'object' && (stored as Partial<ProfilesFile>).schemaVersion === PROFILES_SCHEMA_VERSION);
    const out: Profile[] = [];
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Partial<Profile>;
      if (typeof item.id !== 'string' || !item.id) continue;
      if (typeof item.name !== 'string' || !item.name.trim()) continue;
      out.push({
        id: item.id,
        name: item.name.trim().slice(0, MAX_NAME),
        age: clampAge(item.age),
        avatar: cleanAvatar(item.avatar),
        ...(item.theme ? { theme: normalizeTheme(item.theme) } : {}),
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      });
    }
    this.cache = out;
    if (stored !== null && !hadCurrentSchema) {
      writeJson(this.file, { schemaVersion: PROFILES_SCHEMA_VERSION, profiles: out });
    }
    return out;
  }

  private persist(profiles: Profile[]): void {
    this.cache = profiles;
    writeJson(this.file, { schemaVersion: PROFILES_SCHEMA_VERSION, profiles });
  }

  get(id: string): Profile | null {
    return this.list().find((p) => p.id === id) ?? null;
  }

  create(input: { name: string; age: number; avatar: string; theme?: AppTheme }): Profile {
    const profile: Profile = {
      id: newId('kid'),
      name: cleanName(input.name),
      age: clampAge(input.age),
      avatar: cleanAvatar(input.avatar),
      theme: normalizeTheme(input.theme),
      createdAt: new Date().toISOString(),
    };
    this.persist([...this.list(), profile]);
    return profile;
  }

  update(input: { id: string; name?: string; age?: number; avatar?: string; theme?: AppTheme }): Profile {
    const profiles = this.list();
    const index = profiles.findIndex((p) => p.id === input.id);
    if (index < 0) throw new Error('That profile no longer exists.');
    const current = profiles[index];
    const updated: Profile = {
      ...current,
      name: input.name === undefined ? current.name : cleanName(input.name),
      age: input.age === undefined ? current.age : clampAge(input.age),
      avatar: input.avatar === undefined ? current.avatar : cleanAvatar(input.avatar),
      ...(input.theme === undefined ? {} : { theme: normalizeTheme(input.theme) }),
    };
    const next = [...profiles];
    next[index] = updated;
    this.persist(next);
    return updated;
  }

  remove(id: string): void {
    this.persist(this.list().filter((p) => p.id !== id));
  }
}