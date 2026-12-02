'use client';

import { useState } from 'react';
import Box from '@cloudscape-design/components/box';
import CollectionPreferences from '@cloudscape-design/components/collection-preferences';
import CopyToClipboard from '@cloudscape-design/components/copy-to-clipboard';
import Pagination from '@cloudscape-design/components/pagination';
import ProgressBar from '@cloudscape-design/components/progress-bar';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import TextFilter from '@cloudscape-design/components/text-filter';
import type { TableProps } from '@cloudscape-design/components/table';
import { useCollection } from '@cloudscape-design/collection-hooks';
import type { ReactNode } from 'react';
import { formatNumber, quotaPercent, quotaStatus } from '../lib/format';

export interface AdminTableColumn<T> extends TableProps.ColumnDefinition<T> {
  id: string;
  header: string;
}

export function useAdminTable<T>(
  items: ReadonlyArray<T>,
  options: {
    columns: ReadonlyArray<AdminTableColumn<T>>;
    filteringFunction?: (item: T, filteringText: string) => boolean;
    defaultSortingField?: string;
    defaultSortingDescending?: boolean;
    defaultPageSize?: number;
    empty: ReactNode;
  },
) {
  const [preferences, setPreferences] = useState({
    pageSize: options.defaultPageSize ?? 10,
    wrapLines: false,
    stripedRows: true,
    contentDisplay: options.columns.map((column) => ({ id: column.id, visible: true })),
  });

  const collection = useCollection(items, {
    filtering: {
      empty: options.empty,
      noMatch: <EmptyState>No records match the current filter.</EmptyState>,
      ...(options.filteringFunction ? { filteringFunction: options.filteringFunction } : {}),
    },
    ...(options.defaultSortingField
      ? {
          sorting: {
            defaultState: {
              sortingColumn: { sortingField: options.defaultSortingField },
              isDescending: options.defaultSortingDescending ?? true,
            },
          },
        }
      : {}),
    pagination: { pageSize: preferences.pageSize },
  });

  const visible = new Set(
    preferences.contentDisplay.filter((entry) => entry.visible).map((entry) => entry.id),
  );

  return {
    ...collection,
    columnDefinitions: options.columns.filter((column) => visible.has(column.id)),
    wrapLines: preferences.wrapLines,
    stripedRows: preferences.stripedRows,
    filterNode: (
      <TextFilter
        {...collection.filterProps}
        filteringPlaceholder="Search records"
        filteringAriaLabel="Search records"
      />
    ),
    paginationNode: <Pagination {...collection.paginationProps} />,
    preferencesNode: (
      <CollectionPreferences
        title="Table preferences"
        confirmLabel="Confirm"
        cancelLabel="Cancel"
        preferences={preferences}
        onConfirm={({ detail }) =>
          setPreferences({
            pageSize: detail.pageSize ?? preferences.pageSize,
            wrapLines: detail.wrapLines ?? preferences.wrapLines,
            stripedRows: detail.stripedRows ?? preferences.stripedRows,
            contentDisplay: [...(detail.contentDisplay ?? preferences.contentDisplay)],
          })
        }
        pageSizePreference={{
          title: 'Page size',
          options: [
            { value: 10, label: '10 records' },
            { value: 20, label: '20 records' },
            { value: 50, label: '50 records' },
          ],
        }}
        wrapLinesPreference={{ label: 'Wrap lines', description: 'Show full cell text on multiple lines' }}
        stripedRowsPreference={{ label: 'Striped rows', description: 'Alternate row shading' }}
        contentDisplayPreference={{
          title: 'Column preferences',
          options: options.columns.map((column) => ({ id: column.id, label: column.header })),
        }}
      />
    ),
  };
}

export function QuotaProgress({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number;
}) {
  return (
    <ProgressBar
      value={quotaPercent(used, limit)}
      status={quotaStatus(used, limit)}
      label={label}
      resultText={`${formatNumber(used)} of ${formatNumber(limit)}`}
      additionalInfo={limit > 0 ? 'Resets at 00:00 UTC' : 'Unlimited'}
    />
  );
}

export function JsonView({ value }: { value: unknown }) {
  return (
    <Box variant="pre" fontSize="body-s" margin={{ top: 'n' }}>
      {JSON.stringify(value ?? null, null, 2)}
    </Box>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Box margin={{ vertical: 'l' }} textAlign="center" color="text-body-secondary">
      {children}
    </Box>
  );
}

export function CodeValue({ code }: { code: string }) {
  return (
    <CopyToClipboard
      variant="inline"
      textToCopy={code}
      copyButtonText="Copy code"
      copySuccessText="Activation code copied"
      copyErrorText="Could not copy the code"
      textToDisplay={
        <Box variant="code" fontSize="heading-s">
          {code}
        </Box>
      }
    />
  );
}

export function BoolStatus({ value, trueText, falseText }: { value: boolean; trueText: string; falseText: string }) {
  return (
    <StatusIndicator type={value ? 'success' : 'stopped'}>
      {value ? trueText : falseText}
    </StatusIndicator>
  );
}

export function FieldStack({ children }: { children: ReactNode }) {
  return <SpaceBetween size="l">{children}</SpaceBetween>;
}