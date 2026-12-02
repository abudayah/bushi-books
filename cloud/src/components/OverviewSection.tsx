'use client';

import { useMemo, type ReactNode } from 'react';
import BarChart from '@cloudscape-design/components/bar-chart';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Container from '@cloudscape-design/components/container';
import Grid from '@cloudscape-design/components/grid';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Link from '@cloudscape-design/components/link';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import { formatDateTime, formatNumber } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, QuotaProgress } from './common';

function Kpi({ label, value, footer }: { label: string; value: string; footer: ReactNode }) {
  return (
    <Container>
      <SpaceBetween size="xxs">
        <Box variant="awsui-key-label" color="text-body-secondary">
          {label}
        </Box>
        <Box variant="awsui-value-large" fontSize="display-l" fontWeight="bold">
          {value}
        </Box>
        <Box color="text-body-secondary" fontSize="body-s">
          {footer}
        </Box>
      </SpaceBetween>
    </Container>
  );
}

export default function OverviewSection() {
  const { data, loading, reload, openModal, exportJson } = useAdmin();
  const summary = data.summary;

  const days = useMemo(() => {
    if (!summary) return [];
    return Object.keys(summary.usage.byDay).sort().slice(-14);
  }, [summary]);

  const taskRows = useMemo(() => {
    if (!summary) return [];
    return Object.entries(summary.usage.byTask)
      .map(([task, bucket]) => ({ task, ...bucket }))
      .sort((a, b) => b.calls - a.calls);
  }, [summary]);

  const quotaPressure = useMemo(() => {
    if (!summary) return [];
    return [...summary.groups.list]
      .filter((group) => !group.revoked)
      .sort((a, b) => b.todayQuota.books.used - a.todayQuota.books.used)
      .slice(0, 5);
  }, [summary]);

  if (!summary) {
    return <EmptyState>Loading the fleet overview…</EmptyState>;
  }

  const totals = summary.usage.totals;

  return (
    <SpaceBetween size="l">
      <Header
        variant="h1"
        description={`Pilot fleet activity for ${summary.overview.todayUtc} (UTC). Quotas reset at midnight UTC.`}
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button iconName="refresh" onClick={() => void reload()} loading={loading}>
              Refresh
            </Button>
            <Button variant="primary" onClick={() => openModal({ kind: 'issueCode' })}>
              Issue activation code
            </Button>
          </SpaceBetween>
        }
      >
        Overview
      </Header>

      <ColumnLayout columns={4} variant="text-grid">
        <Kpi
          label="Active activation groups"
          value={formatNumber(summary.groups.active)}
          footer={`${summary.groups.paused} paused · ${summary.groups.revoked} revoked · ${summary.groups.total} total`}
        />
        <Kpi
          label="Active installations"
          value={formatNumber(summary.installations.active)}
          footer={`${summary.installations.revoked} revoked of ${summary.installations.total} registered`}
        />
        <Kpi
          label="Books generated today"
          value={formatNumber(summary.overview.booksGeneratedToday)}
          footer={`${formatNumber(summary.codes.redeemed)} of ${formatNumber(summary.codes.total)} codes redeemed`}
        />
        <Kpi
          label="AI calls today"
          value={formatNumber(summary.overview.aiCallsToday)}
          footer={
            <StatusIndicator type={summary.overview.errorsLast24Hours > 0 ? 'warning' : 'success'}>
              {summary.overview.errorsLast24Hours} provider errors in 24h
            </StatusIndicator>
          }
        />
      </ColumnLayout>

      <Grid gridDefinition={[{ colspan: { default: 12, l: 8 } }, { colspan: { default: 12, l: 4 } }]}>
        <Container header={<Header variant="h2">AI calls — last 14 days</Header>}>
          <BarChart
            series={[
              {
                title: 'Successful calls',
                type: 'bar',
                color: '#0972d3',
                data: days.map((day) => ({
                  x: day,
                  y: Math.max(0, (summary.usage.byDay[day]?.calls ?? 0) - (summary.usage.byDay[day]?.errors ?? 0)),
                })),
              },
              {
                title: 'Failed calls',
                type: 'bar',
                color: '#d13212',
                data: days.map((day) => ({ x: day, y: summary.usage.byDay[day]?.errors ?? 0 })),
              },
            ]}
            xDomain={days}
            xScaleType="categorical"
            xTickFormatter={(value) => String(value).slice(5)}
            yTickFormatter={(value) => formatNumber(value)}
            height={280}
            stackedBars
            hideFilter
            empty={<EmptyState>No AI calls recorded yet.</EmptyState>}
          />
        </Container>
        <Container header={<Header variant="h2">Today at a glance</Header>}>
          <KeyValuePairs
            columns={1}
            items={[
              { label: 'Configuration version', value: `v${data.config?.version ?? '—'}` },
              { label: 'Feedback received', value: formatNumber(data.feedback.length) },
              { label: 'Telemetry events', value: formatNumber(summary.telemetry.recentCount) },
              { label: 'Input tokens', value: formatNumber(totals.inputTokens) },
              { label: 'Output tokens', value: formatNumber(totals.outputTokens) },
              { label: 'Cached tokens', value: formatNumber(totals.cachedTokens) },
              {
                label: 'Teacher skill actions',
                value: formatNumber(summary.teacherSkillLogs.length),
              },
            ]}
          />
        </Container>
      </Grid>

      <Grid gridDefinition={[{ colspan: { default: 12, l: 6 } }, { colspan: { default: 12, l: 6 } }]}>
        <Container header={<Header variant="h2">Usage by task</Header>}>
          <Table
            variant="embedded"
            columnDefinitions={[
              { id: 'task', header: 'Task', cell: (row) => row.task },
              { id: 'calls', header: 'Calls', cell: (row) => formatNumber(row.calls) },
              {
                id: 'errors',
                header: 'Errors',
                cell: (row) =>
                  row.errors > 0 ? (
                    <StatusIndicator type="error">{row.errors}</StatusIndicator>
                  ) : (
                    <Box color="text-body-secondary">0</Box>
                  ),
              },
              {
                id: 'tokens',
                header: 'Tokens',
                cell: (row) => formatNumber(row.inputTokens + row.outputTokens),
              },
            ]}
            items={taskRows}
            empty={<EmptyState>No usage recorded yet.</EmptyState>}
          />
        </Container>
        <Container
          header={
            <Header
              variant="h2"
              actions={<Link href="#/usage">Open usage &amp; telemetry</Link>}
            >
              Recent provider failures
            </Header>
          }
        >
          <Table
            variant="embedded"
            columnDefinitions={[
              { id: 'when', header: 'When', cell: (row) => formatDateTime(row.createdAt) },
              { id: 'task', header: 'Task', cell: (row) => row.task },
              { id: 'model', header: 'Model', cell: (row) => row.model },
              {
                id: 'error',
                header: 'Failure',
                cell: (row) => (
                  <StatusIndicator type="error">
                    {row.errorMessage || row.errorCode || 'Provider error'}
                  </StatusIndicator>
                ),
              },
            ]}
            items={summary.usage.recentErrors.slice(0, 6)}
            empty={<EmptyState>No provider failures in the recent window.</EmptyState>}
          />
        </Container>
      </Grid>

      <Grid gridDefinition={[{ colspan: { default: 12, l: 7 } }, { colspan: { default: 12, l: 5 } }]}>
        <Container
          header={
            <Header variant="h2" actions={<Link href="#/groups">Manage groups</Link>}>
              Today&apos;s quota pressure
            </Header>
          }
        >
          {quotaPressure.length === 0 ? (
            <EmptyState>No active activation groups yet.</EmptyState>
          ) : (
            <SpaceBetween size="m">
              {quotaPressure.map((group) => (
                <SpaceBetween size="xxs" key={group.activationGroupId}>
                  <Box variant="awsui-key-label">{group.label}</Box>
                  <QuotaProgress
                    label="Books"
                    used={group.todayQuota.books.used}
                    limit={group.todayQuota.books.limit}
                  />
                </SpaceBetween>
              ))}
            </SpaceBetween>
          )}
        </Container>
        <Container header={<Header variant="h2">Quick actions</Header>}>
          <SpaceBetween size="xs">
            <Button fullWidth onClick={() => openModal({ kind: 'issueCode' })}>
              Issue an activation code
            </Button>
            <Button fullWidth onClick={() => openModal({ kind: 'skill', skillId: null })}>
              Create a built-in skill
            </Button>
            <Button fullWidth onClick={() => openModal({ kind: 'reference', referenceId: null })}>
              Add a verified reference
            </Button>
            <Button fullWidth href="#/routing">
              Edit AI routing &amp; capabilities
            </Button>
            <Button fullWidth iconName="download" onClick={exportJson}>
              Export full JSON snapshot
            </Button>
          </SpaceBetween>
        </Container>
      </Grid>
    </SpaceBetween>
  );
}