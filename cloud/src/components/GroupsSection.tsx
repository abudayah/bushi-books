'use client';

import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ButtonDropdown from '@cloudscape-design/components/button-dropdown';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import { adminApi, errorMessage, type AdminCode, type AdminGroup } from '../lib/adminApi';
import { formatDateTime, formatNumber, relativeTime } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, QuotaProgress, useAdminTable, type AdminTableColumn } from './common';

export function groupStatus(group: ActivationGroupLike) {
  if (group.revoked) return { type: 'error' as const, text: 'Revoked' };
  if (group.redemptionsPaused) return { type: 'warning' as const, text: 'Paused' };
  return { type: 'success' as const, text: 'Active' };
}

interface ActivationGroupLike {
  revoked: boolean;
  redemptionsPaused: boolean;
}

const columns: ReadonlyArray<AdminTableColumn<AdminGroup>> = [
  {
    id: 'label',
    header: 'Group',
    sortingField: 'label',
    isRowHeader: true,
    minWidth: 200,
    cell: (group) => (
      <SpaceBetween size="xxs">
        <Box variant="strong">{group.label}</Box>
        <Box variant="small" color="text-body-secondary">
          {group.activationGroupId}
          {group.legacy ? ' · migrated pilot' : ''}
        </Box>
      </SpaceBetween>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    width: 130,
    cell: (group) => {
      const status = groupStatus(group);
      return <StatusIndicator type={status.type}>{status.text}</StatusIndicator>;
    },
  },
  {
    id: 'books',
    header: 'Books today',
    width: 130,
    sortingComparator: (a, b) => a.todayQuota.books.used - b.todayQuota.books.used,
    cell: (group) => `${formatNumber(group.todayQuota.books.used)} / ${formatNumber(group.dailyBookLimit)}`,
  },
  {
    id: 'secondary',
    header: 'Secondary today',
    width: 150,
    sortingComparator: (a, b) => a.todayQuota.secondary.used - b.todayQuota.secondary.used,
    cell: (group) =>
      `${formatNumber(group.todayQuota.secondary.used)} / ${formatNumber(group.dailySecondaryLimit)}`,
  },
  {
    id: 'devices',
    header: 'Devices',
    width: 110,
    sortingComparator: (a, b) => a.installationCount - b.installationCount,
    cell: (group) => `${group.activeInstallations} active / ${group.installationCount}`,
  },
  {
    id: 'codes',
    header: 'Codes',
    width: 110,
    sortingComparator: (a, b) => a.codes.length - b.codes.length,
    cell: (group) => (
      <SpaceBetween direction="horizontal" size="xs">
        <span>{group.codes.length}</span>
        {group.codes.some((code) => code.revoked) ? <Badge color="grey">rotated</Badge> : null}
      </SpaceBetween>
    ),
  },
  {
    id: 'createdAt',
    header: 'Created',
    sortingField: 'createdAt',
    width: 200,
    cell: (group) => formatDateTime(group.createdAt),
  },
];

export default function GroupsSection() {
  const { data, loading, selectedId, select, openModal, reload } = useAdmin();
  const groups = data.summary?.groups.list ?? [];
  const table = useAdminTable(groups, {
    columns,
    defaultSortingField: 'createdAt',
    empty: <EmptyState>No activation groups yet. Issue a code to create the first one.</EmptyState>,
    filteringFunction: (group, text) => {
      const needle = text.toLowerCase();
      return (
        group.label.toLowerCase().includes(needle) ||
        group.activationGroupId.toLowerCase().includes(needle) ||
        group.codes.some((code) => code.codePreview.toLowerCase().includes(needle))
      );
    },
  });

  return (
    <Table
      {...table.collectionProps}
      variant="full-page"
      stickyHeader
      loading={loading}
      loadingText="Loading activation groups"
      items={table.items}
      columnDefinitions={table.columnDefinitions}
      trackBy="activationGroupId"
      selectionType="single"
      selectedItems={groups.filter((group) => group.activationGroupId === selectedId)}
      onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.activationGroupId ?? null)}
      wrapLines={table.wrapLines}
      stripedRows={table.stripedRows}
      filter={table.filterNode}
      pagination={table.paginationNode}
      preferences={table.preferencesNode}
      header={
        <Header
          variant="h1"
          counter={`(${groups.length})`}
          description="One entitlement group owns a shared daily allowance across every device that redeems its codes."
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <Button iconName="refresh" onClick={reload}>
                Refresh
              </Button>
              <Button variant="primary" onClick={() => openModal({ kind: 'issueCode' })}>
                Issue activation code
              </Button>
            </SpaceBetween>
          }
        >
          Activation groups &amp; codes
        </Header>
      }
    />
  );
}

export function GroupPanel({ group }: { group: AdminGroup }) {
  const { mutate, openModal, notify, reload } = useAdmin();
  const status = groupStatus(group);

  const rotate = async () => {
    try {
      const issued = await adminApi.rotateCode(group.activationGroupId);
      notify('success', 'Activation code rotated', 'Existing devices keep their credentials.');
      await reload();
      openModal({ kind: 'issuedCode', issued, label: group.label });
    } catch (error) {
      notify('error', 'Rotation failed', errorMessage(error));
    }
  };

  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          { label: 'Status', value: <StatusIndicator type={status.type}>{status.text}</StatusIndicator> },
          { label: 'Group id', value: group.activationGroupId },
          { label: 'Developer mode', value: group.developerModeEnabled ? 'Enabled' : 'Inherited / off' },
          { label: 'Created', value: formatDateTime(group.createdAt) },
          { label: 'Updated', value: formatDateTime(group.updatedAt) },
        ]}
      />

      <SpaceBetween size="m">
        <QuotaProgress
          label="Books today"
          used={group.todayQuota.books.used}
          limit={group.dailyBookLimit}
        />
        <QuotaProgress
          label="Secondary operations today"
          used={group.todayQuota.secondary.used}
          limit={group.dailySecondaryLimit}
        />
      </SpaceBetween>

      <SpaceBetween direction="horizontal" size="xs">
        <Button variant="primary" onClick={rotate}>
          Rotate code
        </Button>
        <Button onClick={() => openModal({ kind: 'group', groupId: group.activationGroupId })}>
          Edit group
        </Button>
      </SpaceBetween>
      <SpaceBetween direction="horizontal" size="xs">
        <Button
          onClick={() =>
            mutate(
              () =>
                adminApi.updateGroup(group.activationGroupId, {
                  redemptionsPaused: !group.redemptionsPaused,
                }),
              group.redemptionsPaused ? 'Redemptions resumed' : 'Redemptions paused',
            )
          }
        >
          {group.redemptionsPaused ? 'Resume redemptions' : 'Pause redemptions'}
        </Button>
        <Button
          onClick={() =>
            mutate(
              () => adminApi.updateGroup(group.activationGroupId, { revoked: !group.revoked }),
              group.revoked ? 'Group restored' : 'Group revoked',
            )
          }
        >
          {group.revoked ? 'Restore group' : 'Revoke group'}
        </Button>
      </SpaceBetween>

      <Container header={<Header variant="h2" counter={`(${group.codes.length})`}>Activation codes</Header>}>
        {group.codes.length === 0 ? (
          <EmptyState>No codes are linked to this group.</EmptyState>
        ) : (
          <SpaceBetween size="m">
            {group.codes.map((code) => (
              <CodeCard key={code.codeId} code={code} />
            ))}
          </SpaceBetween>
        )}
      </Container>

      <Container
        header={
          <Header variant="h2" counter={`(${group.installations.length})`}>
            Linked installations
          </Header>
        }
      >
        {group.installations.length === 0 ? (
          <EmptyState>No device has redeemed this group yet.</EmptyState>
        ) : (
          <SpaceBetween size="s">
            {group.installations.map((installation) => (
              <KeyValuePairs
                key={installation.installationId}
                columns={1}
                items={[
                  {
                    label: installation.label || installation.installationId,
                    value: (
                      <SpaceBetween direction="horizontal" size="xs">
                        <StatusIndicator type={installation.revoked ? 'error' : 'success'}>
                          {installation.revoked ? 'Revoked' : 'Active'}
                        </StatusIndicator>
                        <Box variant="small" color="text-body-secondary">
                          {installation.os ?? 'unknown OS'} · {installation.appVersion ?? 'unknown version'} ·{' '}
                          {relativeTime(installation.lastActiveAt)}
                        </Box>
                      </SpaceBetween>
                    ),
                  },
                ]}
              />
            ))}
          </SpaceBetween>
        )}
      </Container>
    </SpaceBetween>
  );
}

function CodeCard({ code }: { code: AdminCode }) {
  const { mutate } = useAdmin();
  const state = code.revoked
    ? { type: 'error' as const, text: 'Revoked' }
    : code.redemptionsPaused
      ? { type: 'warning' as const, text: 'Paused' }
      : { type: 'success' as const, text: 'Active' };

  return (
    <Container
      header={
        <Header
          variant="h3"
          actions={
            <ButtonDropdown
              variant="icon"
              items={[
                { id: 'pause', text: code.redemptionsPaused ? 'Resume redemptions' : 'Pause redemptions', disabled: code.revoked },
                { id: 'revoke', text: code.revoked ? 'Restore code' : 'Revoke code' },
              ]}
              onItemClick={({ detail }) => {
                if (detail.id === 'pause') {
                  mutate(
                    () => adminApi.updateCode(code.codeId, { redemptionsPaused: !code.redemptionsPaused }),
                    code.redemptionsPaused ? 'Code redemptions resumed' : 'Code redemptions paused',
                  );
                }
                if (detail.id === 'revoke') {
                  mutate(
                    () => adminApi.updateCode(code.codeId, { revoked: !code.revoked }),
                    code.revoked ? 'Code restored' : 'Code revoked',
                  );
                }
              }}
            />
          }
        >
          <Box variant="code">{code.codePreview}</Box>
        </Header>
      }
    >
      <KeyValuePairs
        columns={1}
        items={[
          { label: 'State', value: <StatusIndicator type={state.type}>{state.text}</StatusIndicator> },
          { label: 'Mode', value: code.mode },
          { label: 'Redemptions', value: formatNumber(code.redemptionCount ?? 0) },
          { label: 'Last redeemed', value: relativeTime(code.lastRedeemedAt) },
          { label: 'Created', value: formatDateTime(code.createdAt) },
          ...(code.rotatedAt ? [{ label: 'Rotated', value: formatDateTime(code.rotatedAt) }] : []),
        ]}
      />
    </Container>
  );
}