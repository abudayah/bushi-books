'use client';

import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import { adminApi, type AdminInstallation } from '../lib/adminApi';
import { formatDateTime, formatNumber, relativeTime } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, useAdminTable, type AdminTableColumn } from './common';

export interface InstallationRow extends AdminInstallation {
  groupLabel: string;
}

export function installationRows(groups: ReadonlyArray<{ label: string; installations: AdminInstallation[] }>) {
  const seen = new Set<string>();
  const rows: InstallationRow[] = [];
  for (const group of groups) {
    for (const installation of group.installations) {
      if (seen.has(installation.installationId)) continue;
      seen.add(installation.installationId);
      rows.push({ ...installation, groupLabel: group.label });
    }
  }
  return rows;
}

const columns: ReadonlyArray<AdminTableColumn<InstallationRow>> = [
  {
    id: 'label',
    header: 'Installation',
    sortingField: 'label',
    isRowHeader: true,
    minWidth: 200,
    cell: (row) => (
      <SpaceBetween size="xxs">
        <Box variant="strong">{row.label || row.installationId}</Box>
        <Box variant="small" color="text-body-secondary">
          {row.displayName ? `${row.displayName} · ` : ''}
          {row.installationId}
        </Box>
      </SpaceBetween>
    ),
  },
  {
    id: 'email',
    header: 'Contact',
    sortingField: 'email',
    minWidth: 180,
    cell: (row) => row.email ?? '—',
  },
  {
    id: 'status',
    header: 'Status',
    width: 160,
    cell: (row) => (
      <SpaceBetween direction="horizontal" size="xs">
        <StatusIndicator type={row.revoked ? 'error' : 'success'}>
          {row.revoked ? 'Revoked' : 'Active'}
        </StatusIndicator>
        {row.developerModeEnabled ? <Badge color="blue">Dev</Badge> : null}
      </SpaceBetween>
    ),
  },
  {
    id: 'mode',
    header: 'Mode',
    sortingField: 'mode',
    width: 110,
    cell: (row) => <Badge color={row.mode === 'teacher' ? 'green' : 'grey'}>{row.mode}</Badge>,
  },
  {
    id: 'group',
    header: 'Group',
    sortingField: 'groupLabel',
    minWidth: 160,
    cell: (row) => row.groupLabel,
  },
  {
    id: 'platform',
    header: 'Platform',
    width: 160,
    cell: (row) => `${row.os ?? '—'} · ${row.appVersion ?? '—'}`,
  },
  {
    id: 'limits',
    header: 'Daily limits',
    width: 140,
    cell: (row) => `${formatNumber(row.dailyBookLimit)} books · ${formatNumber(row.dailySecondaryLimit)} ops`,
  },
  {
    id: 'lastActiveAt',
    header: 'Last active',
    sortingField: 'lastActiveAt',
    width: 160,
    cell: (row) => relativeTime(row.lastActiveAt),
  },
];

export default function InstallationsSection() {
  const { data, loading, selectedId, select, openModal, reload } = useAdmin();
  const rows = installationRows(data.summary?.groups.list ?? []);
  const table = useAdminTable(rows, {
    columns,
    defaultSortingField: 'lastActiveAt',
    empty: <EmptyState>No installation has activated against this cloud yet.</EmptyState>,
    filteringFunction: (row, text) => {
      const needle = text.toLowerCase();
      return [row.label, row.displayName, row.email, row.os, row.appVersion, row.installationId, row.groupLabel]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    },
  });

  return (
    <Table
      {...table.collectionProps}
      variant="full-page"
      stickyHeader
      loading={loading}
      loadingText="Loading installations"
      items={table.items}
      columnDefinitions={table.columnDefinitions}
      trackBy="installationId"
      selectionType="single"
      selectedItems={rows.filter((row) => row.installationId === selectedId)}
      onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.installationId ?? null)}
      wrapLines={table.wrapLines}
      stripedRows={table.stripedRows}
      filter={table.filterNode}
      pagination={table.paginationNode}
      preferences={table.preferencesNode}
      header={
        <Header
          variant="h1"
          counter={`(${rows.length})`}
          description="Every activated desktop install, its entitlement group and its admin-controlled overrides."
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <Button iconName="refresh" onClick={reload}>
                Refresh
              </Button>
              <Button
                disabled={!selectedId}
                onClick={() => selectedId && openModal({ kind: 'installation', installationId: selectedId })}
              >
                Edit installation
              </Button>
            </SpaceBetween>
          }
        >
          Installations
        </Header>
      }
    />
  );
}

export function InstallationPanel({ row }: { row: InstallationRow }) {
  const { mutate, openModal } = useAdmin();
  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          {
            label: 'Status',
            value: (
              <SpaceBetween direction="horizontal" size="xs">
                <StatusIndicator type={row.revoked ? 'error' : 'success'}>
                  {row.revoked ? 'Revoked' : 'Active'}
                </StatusIndicator>
                {row.developerModeEnabled ? <Badge color="blue">Developer mode</Badge> : null}
              </SpaceBetween>
            ),
          },
          { label: 'Installation id', value: row.installationId },
          { label: 'Display name', value: row.displayName || '—' },
          { label: 'Contact email', value: row.email || '—' },
          { label: 'Mode', value: row.mode },
          { label: 'Activation group', value: `${row.groupLabel} (${row.activationGroupId ?? '—'})` },
          { label: 'Daily book limit', value: formatNumber(row.dailyBookLimit) },
          { label: 'Daily secondary limit', value: formatNumber(row.dailySecondaryLimit) },
          { label: 'Platform', value: `${row.os ?? '—'} · ${row.appVersion ?? '—'}` },
          { label: 'Activated', value: formatDateTime(row.createdAt) },
          { label: 'Last active', value: formatDateTime(row.lastActiveAt) },
        ]}
      />
      <SpaceBetween direction="horizontal" size="xs">
        <Button
          variant="primary"
          onClick={() => openModal({ kind: 'installation', installationId: row.installationId })}
        >
          Edit installation
        </Button>
        <Button
          onClick={() =>
            mutate(
              () => adminApi.updateInstallation(row.installationId, { revoked: !row.revoked }),
              row.revoked ? 'Installation restored' : 'Installation revoked',
            )
          }
        >
          {row.revoked ? 'Restore' : 'Revoke'}
        </Button>
      </SpaceBetween>
    </SpaceBetween>
  );
}