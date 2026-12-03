'use client';

import { useState } from 'react';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import Tabs from '@cloudscape-design/components/tabs';
import type { StoredTelemetryEvent, UsageLogRecord } from '../server/core/types';
import { formatDateTime, formatDuration, formatNumber, formatTokens, slotLabel } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, JsonView, useAdminTable, type AdminTableColumn } from './common';

const usageColumns: ReadonlyArray<AdminTableColumn<UsageLogRecord>> = [
  {
    id: 'createdAt',
    header: 'Time',
    sortingField: 'createdAt',
    isRowHeader: true,
    width: 200,
    cell: (row) => formatDateTime(row.createdAt),
  },
  {
    id: 'task',
    header: 'Task',
    sortingField: 'task',
    width: 140,
    cell: (row) => <Badge color="blue">{slotLabel(row.task)}</Badge>,
  },
  {
    id: 'status',
    header: 'Result',
    sortingField: 'status',
    width: 120,
    cell: (row) => (
      <StatusIndicator type={row.status === 'ok' ? 'success' : 'error'}>
        {row.status === 'ok' ? 'OK' : 'Error'}
      </StatusIndicator>
    ),
  },
  {
    id: 'model',
    header: 'Model',
    sortingField: 'model',
    minWidth: 180,
    cell: (row) => (
      <SpaceBetween size="xxs">
        <Box variant="code">{row.model}</Box>
        {row.routeAttempts && row.routeAttempts.length > 1 ? (
          <Box variant="small" color="text-body-secondary">
            {row.routeAttempts.length} route attempts
          </Box>
        ) : null}
      </SpaceBetween>
    ),
  },
  {
    id: 'durationMs',
    header: 'Latency',
    sortingField: 'durationMs',
    width: 120,
    cell: (row) => formatDuration(row.durationMs),
  },
  {
    id: 'tokens',
    header: 'Tokens',
    width: 240,
    sortingComparator: (a, b) => a.inputTokens + a.outputTokens - (b.inputTokens + b.outputTokens),
    cell: (row) => formatTokens(row.inputTokens, row.outputTokens, row.cachedTokens),
  },
  {
    id: 'bookId',
    header: 'Book',
    sortingField: 'bookId',
    minWidth: 160,
    cell: (row) => row.bookId ?? '—',
  },
  {
    id: 'installationId',
    header: 'Installation',
    sortingField: 'installationId',
    minWidth: 160,
    cell: (row) => row.installationId,
  },
];

const telemetryColumns: ReadonlyArray<AdminTableColumn<StoredTelemetryEvent>> = [
  {
    id: 'timestamp',
    header: 'Time',
    sortingField: 'timestamp',
    isRowHeader: true,
    width: 200,
    cell: (row) => formatDateTime(row.timestamp),
  },
  {
    id: 'type',
    header: 'Event',
    sortingField: 'type',
    minWidth: 200,
    cell: (row) => <Box variant="code">{row.type}</Box>,
  },
  {
    id: 'installationId',
    header: 'Installation',
    sortingField: 'installationId',
    minWidth: 160,
    cell: (row) => row.installationId,
  },
  {
    id: 'activationGroupId',
    header: 'Group',
    sortingField: 'activationGroupId',
    minWidth: 160,
    cell: (row) => row.activationGroupId,
  },
  {
    id: 'platform',
    header: 'Platform',
    width: 160,
    cell: (row) => `${row.os ?? '—'} · ${row.appVersion ?? '—'}`,
  },
  {
    id: 'payload',
    header: 'Payload keys',
    width: 140,
    cell: (row) => formatNumber(Object.keys(row.payload ?? {}).length),
  },
  {
    id: 'receivedAt',
    header: 'Received',
    sortingField: 'receivedAt',
    width: 200,
    cell: (row) => formatDateTime(row.receivedAt),
  },
];

export default function UsageSection() {
  const { data, loading, selectedId, select, reload } = useAdmin();
  const [activeTab, setActiveTab] = useState('usage');

  const usageTable = useAdminTable(data.usage, {
    columns: usageColumns,
    defaultSortingField: 'createdAt',
    empty: <EmptyState>No AI calls have been logged yet.</EmptyState>,
    filteringFunction: (row, text) => {
      const needle = text.toLowerCase();
      return [row.task, row.model, row.status, row.bookId, row.installationId, row.errorCode]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    },
  });

  const telemetryTable = useAdminTable(data.telemetry, {
    columns: telemetryColumns,
    defaultSortingField: 'timestamp',
    empty: <EmptyState>No telemetry events have been received yet.</EmptyState>,
    filteringFunction: (row, text) => {
      const needle = text.toLowerCase();
      return [row.type, row.installationId, row.activationGroupId, row.os, row.appVersion]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    },
  });

  return (
    <SpaceBetween size="l">
      <Header
        variant="h1"
        description="Per-call provider usage and the privacy-scrubbed event stream sent by installed apps."
        actions={
          <Button iconName="refresh" onClick={reload}>
            Refresh
          </Button>
        }
      >
        Usage &amp; telemetry
      </Header>
      <Tabs
        activeTabId={activeTab}
        onChange={({ detail }) => setActiveTab(detail.activeTabId)}
        tabs={[
          {
            id: 'usage',
            label: `Usage logs (${data.usage.length})`,
            content: (
              <Table
                {...usageTable.collectionProps}
                variant="full-page"
                stickyHeader
                loading={loading}
                loadingText="Loading usage logs"
                items={usageTable.items}
                columnDefinitions={usageTable.columnDefinitions}
                trackBy="usageId"
                selectionType="single"
                selectedItems={data.usage.filter((row) => row.usageId === selectedId)}
                onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.usageId ?? null)}
                wrapLines={usageTable.wrapLines}
                stripedRows={usageTable.stripedRows}
                filter={usageTable.filterNode}
                pagination={usageTable.paginationNode}
                preferences={usageTable.preferencesNode}
                header={<Header variant="h2" counter={`(${data.usage.length})`}>AI calls</Header>}
              />
            ),
          },
          {
            id: 'telemetry',
            label: `Telemetry events (${data.telemetry.length})`,
            content: (
              <Table
                {...telemetryTable.collectionProps}
                variant="full-page"
                stickyHeader
                loading={loading}
                loadingText="Loading telemetry events"
                items={telemetryTable.items}
                columnDefinitions={telemetryTable.columnDefinitions}
                trackBy={(row) => `${row.installationId}:${row.eventId}`}
                selectionType="single"
                selectedItems={data.telemetry.filter((row) => row.eventId === selectedId)}
                onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.eventId ?? null)}
                wrapLines={telemetryTable.wrapLines}
                stripedRows={telemetryTable.stripedRows}
                filter={telemetryTable.filterNode}
                pagination={telemetryTable.paginationNode}
                preferences={telemetryTable.preferencesNode}
                header={<Header variant="h2" counter={`(${data.telemetry.length})`}>Client events</Header>}
              />
            ),
          },
        ]}
      />
    </SpaceBetween>
  );
}

export function UsagePanel({ row }: { row: UsageLogRecord }) {
  const costLabel =
    row.estimatedCostUsd === undefined
      ? '—'
      : row.estimatedCostUsd === 0
        ? '$0.00'
        : row.estimatedCostUsd < 0.01
          ? `$${row.estimatedCostUsd.toFixed(6)}`
          : `$${row.estimatedCostUsd.toFixed(4)}`;

  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          {
            label: 'Result',
            value: (
              <StatusIndicator type={row.status === 'ok' ? 'success' : 'error'}>
                {row.status === 'ok' ? 'Completed' : row.errorCode ?? 'Failed'}
              </StatusIndicator>
            ),
          },
          { label: 'Usage id', value: row.usageId },
          { label: 'Task', value: slotLabel(row.task) },
          { label: 'Provider', value: row.provider ?? '—' },
          { label: 'Model', value: row.model },
          {
            label: 'Cost (USD)',
            value: (
              <SpaceBetween direction="horizontal" size="xs">
                <span>{costLabel}</span>
                {row.costSource ? (
                  <Badge color={row.costSource === 'provider_reported' ? 'green' : 'grey'}>
                    {row.costSource === 'provider_reported' ? 'Provider-reported' : 'Estimated'}
                  </Badge>
                ) : null}
              </SpaceBetween>
            ),
          },
          { label: 'Latency', value: formatDuration(row.durationMs) },
          { label: 'Input tokens', value: formatNumber(row.inputTokens) },
          { label: 'Output tokens', value: formatNumber(row.outputTokens) },
          { label: 'Cached tokens', value: formatNumber(row.cachedTokens) },
          ...(row.cacheWriteTokens ? [{ label: 'Cache write tokens', value: formatNumber(row.cacheWriteTokens) }] : []),
          ...(row.audioTokens ? [{ label: 'Audio tokens', value: formatNumber(row.audioTokens) }] : []),
          ...(row.imageCount ? [{ label: 'Images', value: formatNumber(row.imageCount) }] : []),
          ...(row.refImageCount ? [{ label: 'Reference images', value: formatNumber(row.refImageCount) }] : []),
          ...(row.charCount ? [{ label: 'Characters', value: formatNumber(row.charCount) }] : []),
          { label: 'Book', value: row.bookId ?? '—' },
          { label: 'Installation', value: row.installationId },
          { label: 'UTC date', value: row.utcDate },
          { label: 'Provider request id', value: row.providerRequestId ?? '—' },
          { label: 'Created', value: formatDateTime(row.createdAt) },
        ]}
      />
      {row.errorMessage ? (
        <Container header={<Header variant="h2">Provider error</Header>}>
          <Box color="text-status-error">{row.errorMessage}</Box>
        </Container>
      ) : null}
      <Container
        header={
          <Header variant="h2" counter={`(${row.routeAttempts?.length ?? 0})`}>
            Route attempts
          </Header>
        }
      >
        {row.routeAttempts?.length ? (
          <SpaceBetween size="s">
            {row.routeAttempts.map((attempt, index) => (
              <KeyValuePairs
                key={`${attempt.provider}-${attempt.model}-${index}`}
                columns={1}
                items={[
                  {
                    label: `${index + 1}. ${attempt.provider} · ${attempt.model}`,
                    value: (
                      <SpaceBetween direction="horizontal" size="xs">
                        <StatusIndicator type={attempt.outcome === 'ok' ? 'success' : 'error'}>
                          {attempt.outcome === 'ok' ? 'OK' : `HTTP ${attempt.status ?? 'error'}`}
                        </StatusIndicator>
                        <Box variant="small" color="text-body-secondary">
                          {formatDuration(attempt.durationMs)}
                        </Box>
                      </SpaceBetween>
                    ),
                  },
                  ...(attempt.errorMessage
                    ? [{ label: 'Detail', value: attempt.errorMessage }]
                    : []),
                ]}
              />
            ))}
          </SpaceBetween>
        ) : (
          <EmptyState>Single-attempt call; no failover was needed.</EmptyState>
        )}
      </Container>
    </SpaceBetween>
  );
}

export function TelemetryPanel({ row }: { row: StoredTelemetryEvent }) {
  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          { label: 'Event type', value: <Box variant="code">{row.type}</Box> },
          { label: 'Event id', value: row.eventId },
          { label: 'Installation', value: row.installationId },
          { label: 'Activation group', value: row.activationGroupId },
          { label: 'Platform', value: `${row.os ?? '—'} · ${row.appVersion ?? '—'}` },
          { label: 'Client timestamp', value: formatDateTime(row.timestamp) },
          { label: 'Received', value: formatDateTime(row.receivedAt) },
        ]}
      />
      <Container header={<Header variant="h2">Payload</Header>}>
        {row.payload && Object.keys(row.payload).length ? (
          <JsonView value={row.payload} />
        ) : (
          <EmptyState>This event carried no payload.</EmptyState>
        )}
      </Container>
    </SpaceBetween>
  );
}