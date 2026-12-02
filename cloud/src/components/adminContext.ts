'use client';

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { FlashbarProps } from '@cloudscape-design/components/flashbar';
import type {
  FeedbackRecord,
  ServerConfig,
  AiProvider,
  StoredTelemetryEvent,
  UsageLogRecord,
} from '../server/core/types';
import type { AdminSummary, IssuedCode } from '../lib/adminApi';

export type SectionId =
  | 'overview'
  | 'groups'
  | 'installations'
  | 'routing'
  | 'analytics'
  | 'skills'
  | 'usage'
  | 'feedback';

export const SECTIONS: ReadonlyArray<{ id: SectionId; label: string; href: string }> = [
  { id: 'overview', label: 'Overview', href: '#/overview' },
  { id: 'groups', label: 'Activation Groups & Codes', href: '#/groups' },
  { id: 'installations', label: 'Installations', href: '#/installations' },
  { id: 'routing', label: 'AI Routing & Capabilities', href: '#/routing' },
  { id: 'analytics', label: 'Analytics & Unit Costs', href: '#/analytics' },
  { id: 'skills', label: 'Built-in Skills & References', href: '#/skills' },
  { id: 'usage', label: 'Usage & Telemetry', href: '#/usage' },
  { id: 'feedback', label: 'Feedback', href: '#/feedback' },
];

export function sectionFromHash(hash: string): SectionId {
  const id = hash.replace(/^#\/?/, '');
  return SECTIONS.find((section) => section.id === id)?.id ?? 'overview';
}

export type ModalState =
  | { kind: 'issueCode' }
  | { kind: 'group'; groupId: string }
  | { kind: 'installation'; installationId: string }
  | { kind: 'skill'; skillId: string | null }
  | { kind: 'reference'; referenceId: string | null }
  | { kind: 'issuedCode'; issued: IssuedCode; label: string }
  | null;

export interface AdminData {
  summary: AdminSummary | null;
  config: ServerConfig | null;
  usage: UsageLogRecord[];
  telemetry: StoredTelemetryEvent[];
  feedback: FeedbackRecord[];
  providerCredentials: Record<AiProvider, boolean>;
}

export const EMPTY_DATA: AdminData = {
  summary: null,
  config: null,
  usage: [],
  telemetry: [],
  feedback: [],
  providerCredentials: { alibaba: false, gemini: false, bedrock: false, bfl: false, recraft: false, inworld: false },
};

export interface AdminContextValue {
  email: string;
  data: AdminData;
  loading: boolean;
  section: SectionId;
  selectedId: string | null;
  select: (id: string | null) => void;
  modal: ModalState;
  openModal: (modal: NonNullable<ModalState>) => void;
  closeModal: () => void;
  notify: (type: FlashbarProps.Type, header: string, content?: ReactNode) => void;
  reload: () => Promise<void>;
  mutate: <T>(action: () => Promise<T>, success: string) => Promise<T | null>;
  signOut: () => void;
  exportJson: () => void;
}

export const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const context = useContext(AdminContext);
  if (!context) throw new Error('useAdmin must be used inside AdminConsole.');
  return context;
}