'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import AppLayout from '@cloudscape-design/components/app-layout';
import Box from '@cloudscape-design/components/box';
import Flashbar from '@cloudscape-design/components/flashbar';
import SideNavigation from '@cloudscape-design/components/side-navigation';
import SplitPanel from '@cloudscape-design/components/split-panel';
import Spinner from '@cloudscape-design/components/spinner';
import TopNavigation from '@cloudscape-design/components/top-navigation';
import type { FlashbarProps } from '@cloudscape-design/components/flashbar';
import { adminApi, downloadJson, errorMessage, type SessionState } from '../lib/adminApi';
import {
  AdminContext,
  EMPTY_DATA,
  SECTIONS,
  sectionFromHash,
  type AdminData,
  type ModalState,
  type SectionId,
} from './adminContext';
import FeedbackSection, { FeedbackPanel } from './FeedbackSection';
import GroupsSection, { GroupPanel } from './GroupsSection';
import InstallationsSection, { InstallationPanel, installationRows } from './InstallationsSection';
import AdminModals from './modals';
import AnalyticsSection from './AnalyticsSection';
import OverviewSection from './OverviewSection';
import RoutingSection from './RoutingSection';
import SignInScreen from './SignInScreen';
import SkillsSection, { ReferencePanel, SkillPanel } from './SkillsSection';
import UsageSection, { TelemetryPanel, UsagePanel } from './UsageSection';

const SECTION_COMPONENTS: Record<SectionId, () => JSX.Element> = {
  overview: OverviewSection,
  groups: GroupsSection,
  installations: InstallationsSection,
  routing: RoutingSection,
  analytics: AnalyticsSection,
  skills: SkillsSection,
  usage: UsageSection,
  feedback: FeedbackSection,
};

export default function AdminConsole() {
  const [session, setSession] = useState<SessionState | null>(null);
  const [data, setData] = useState<AdminData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<SectionId>('overview');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitSize, setSplitSize] = useState(420);
  const [modal, setModal] = useState<ModalState>(null);
  const [flashes, setFlashes] = useState<FlashbarProps.MessageDefinition[]>([]);
  const [navigationOpen, setNavigationOpen] = useState(true);
  const flashId = useRef(0);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    setSection(sectionFromHash(window.location.hash));
    const onHashChange = () => {
      setSection(sectionFromHash(window.location.hash));
      setSelectedId(null);
      setSplitOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    const pending = timers.current;
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      pending.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  const notify = useCallback(
    (type: FlashbarProps.Type, header: string, content?: ReactNode) => {
      const id = `flash-${++flashId.current}`;
      setFlashes((current) => [
        ...current.slice(-2),
        {
          id,
          type,
          header,
          content,
          dismissible: true,
          onDismiss: () => setFlashes((items) => items.filter((item) => item.id !== id)),
        },
      ]);
      if (type === 'success') {
        timers.current.push(
          window.setTimeout(
            () => setFlashes((items) => items.filter((item) => item.id !== id)),
            6000,
          ),
        );
      }
    },
    [],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [summary, config, usage, telemetry, feedback] = await Promise.all([
        adminApi.summary(),
        adminApi.config(),
        adminApi.usage(),
        adminApi.telemetry(),
        adminApi.feedback(),
      ]);
      setData({
        summary,
        config: config.config,
        usage: usage.usage,
        telemetry: telemetry.events,
        feedback: feedback.feedback,
        providerCredentials: config.providerCredentials,
      });
    } catch (error) {
      notify('error', 'Could not load admin data', errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    let active = true;
    adminApi
      .session()
      .then((state) => {
        if (active) setSession(state);
      })
      .catch(() => {
        if (active) setSession({ authenticated: false, email: null, authorized: false });
      });
    return () => {
      active = false;
    };
  }, []);

  const authorized = session?.authenticated === true && session.authorized === true;

  useEffect(() => {
    if (authorized) void reload();
  }, [authorized, reload]);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setSplitOpen(id !== null);
  }, []);

  const mutate = useCallback(
    async <T,>(action: () => Promise<T>, success: string): Promise<T | null> => {
      try {
        const result = await action();
        notify('success', success);
        await reload();
        return result;
      } catch (error) {
        notify('error', 'Action failed', errorMessage(error));
        return null;
      }
    },
    [notify, reload],
  );

  const signOut = useCallback(() => {
    void (async () => {
      try {
        await adminApi.signOut();
      } catch {
        // The local session is cleared regardless of the server response.
      }
      setSession({ authenticated: false, email: null, authorized: false });
      setData(EMPTY_DATA);
      setSelectedId(null);
      setSplitOpen(false);
      setModal(null);
    })();
  }, []);

  const exportJson = useCallback(() => {
    void (async () => {
      try {
        const snapshot = await adminApi.exportJson();
        downloadJson(`bushi-books-admin-${new Date().toISOString().slice(0, 10)}.json`, snapshot);
        notify('success', 'JSON snapshot exported');
      } catch (error) {
        notify('error', 'Export failed', errorMessage(error));
      }
    })();
  }, [notify]);

  const splitContent = useMemo(() => {
    if (!selectedId) return null;
    switch (section) {
      case 'groups': {
        const group = data.summary?.groups.list.find(
          (entry) => entry.activationGroupId === selectedId,
        );
        return group ? { header: group.label, node: <GroupPanel group={group} /> } : null;
      }
      case 'installations': {
        const row = installationRows(data.summary?.groups.list ?? []).find(
          (entry) => entry.installationId === selectedId,
        );
        return row ? { header: row.label, node: <InstallationPanel row={row} /> } : null;
      }
      case 'usage': {
        const usage = data.usage.find((entry) => entry.usageId === selectedId);
        if (usage) return { header: `${usage.task} · ${usage.model}`, node: <UsagePanel row={usage} /> };
        const event = data.telemetry.find((entry) => entry.eventId === selectedId);
        return event ? { header: event.type, node: <TelemetryPanel row={event} /> } : null;
      }
      case 'skills': {
        const skill = data.config?.builtinSkills.find((entry) => entry.id === selectedId);
        if (skill) return { header: skill.name, node: <SkillPanel skill={skill} /> };
        const reference = data.config?.verifiedReferences.find((entry) => entry.id === selectedId);
        return reference
          ? { header: reference.titleEn, node: <ReferencePanel entry={reference} /> }
          : null;
      }
      case 'feedback': {
        const row = data.feedback.find((entry) => entry.feedbackId === selectedId);
        return row ? { header: `${row.type} · ${row.screen}`, node: <FeedbackPanel row={row} /> } : null;
      }
      default:
        return null;
    }
  }, [section, selectedId, data]);

  const contextValue = useMemo(
    () => ({
      email: session?.email ?? '',
      data,
      loading,
      section,
      selectedId,
      select,
      modal,
      openModal: (next: NonNullable<ModalState>) => setModal(next),
      closeModal: () => setModal(null),
      notify,
      reload,
      mutate,
      signOut,
      exportJson,
    }),
    [session?.email, data, loading, section, selectedId, select, modal, notify, reload, mutate, signOut, exportJson],
  );

  if (!session) {
    return (
      <Box margin="l" textAlign="center">
        <Spinner size="large" />
      </Box>
    );
  }

  if (!authorized) {
    return (
      <SignInScreen
        notice={
          session.authenticated
            ? `${session.email ?? 'This account'} is not on the owner allowlist. Sign in with an authorized owner account.`
            : undefined
        }
        onSignedIn={() => {
          void adminApi
            .session()
            .then(setSession)
            .catch(() => setSession({ authenticated: false, email: null, authorized: false }));
        }}
      />
    );
  }

  const Section = SECTION_COMPONENTS[section];

  return (
    <AdminContext.Provider value={contextValue}>
      <div id="h">
        <TopNavigation
          identity={{
            href: '#/overview',
            title: 'Bushi Books Cloud Admin · BETA',
            logo: { src: '/icon.png', alt: 'Bushi Books' },
          }}
          utilities={[
            { type: 'button', text: session.email ?? 'Owner', iconName: 'user-profile' },
            { type: 'button', text: 'Export JSON', iconName: 'download', onClick: exportJson },
            { type: 'button', text: 'Sign out', onClick: signOut },
          ]}
        />
      </div>
      <AppLayout
        headerSelector="#h"
        navigationOpen={navigationOpen}
        onNavigationChange={({ detail }) => setNavigationOpen(detail.open)}
        navigationWidth={280}
        toolsHide
        stickyNotifications
        navigation={
          <SideNavigation
            header={{ href: '#/overview', text: 'Pilot operations' }}
            activeHref={`#/${section}`}
            items={SECTIONS.map((entry) => ({ type: 'link', text: entry.label, href: entry.href }))}
          />
        }
        notifications={<Flashbar items={flashes} />}
        content={
          loading && !data.summary ? (
            <Box margin="l" textAlign="center">
              <Spinner size="large" />
            </Box>
          ) : (
            <Section />
          )
        }
        splitPanelOpen={splitOpen && splitContent !== null}
        onSplitPanelToggle={({ detail }) => setSplitOpen(detail.open)}
        splitPanelSize={splitSize}
        onSplitPanelResize={({ detail }) => setSplitSize(detail.size)}
        splitPanel={
          splitContent ? (
            <SplitPanel header={splitContent.header}>{splitContent.node}</SplitPanel>
          ) : undefined
        }
      />
      <AdminModals />
    </AdminContext.Provider>
  );
}