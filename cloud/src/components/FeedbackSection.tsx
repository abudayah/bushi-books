'use client';

import { useMemo, useState } from 'react';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Container from '@cloudscape-design/components/container';
import Grid from '@cloudscape-design/components/grid';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Table from '@cloudscape-design/components/table';
import type { FeedbackRecord } from '../server/core/types';
import { formatDateTime, languageLabel } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, useAdminTable, type AdminTableColumn } from './common';

const columns: ReadonlyArray<AdminTableColumn<FeedbackRecord>> = [
  {
    id: 'createdAt',
    header: 'Received',
    sortingField: 'createdAt',
    isRowHeader: true,
    width: 200,
    cell: (row) => formatDateTime(row.createdAt),
  },
  {
    id: 'type',
    header: 'Type',
    sortingField: 'type',
    width: 130,
    cell: (row) => (
      <Badge color={row.type === 'issue' ? 'red' : 'blue'}>{row.type}</Badge>
    ),
  },
  {
    id: 'screen',
    header: 'Screen',
    sortingField: 'screen',
    width: 150,
    cell: (row) => row.screen,
  },
  {
    id: 'message',
    header: 'Message',
    minWidth: 280,
    cell: (row) => (
      <Box variant="p" margin={{ top: 'n', bottom: 'n' }}>
        {row.message.length > 140 ? `${row.message.slice(0, 140)}…` : row.message}
      </Box>
    ),
  },
  {
    id: 'language',
    header: 'Language',
    sortingField: 'language',
    width: 120,
    cell: (row) => <Badge color="grey">{languageLabel(row.language)}</Badge>,
  },
  {
    id: 'bookTitle',
    header: 'Book',
    sortingField: 'bookTitle',
    minWidth: 160,
    cell: (row) => row.bookTitle ?? row.bookId ?? '—',
  },
  {
    id: 'installationId',
    header: 'Installation',
    sortingField: 'installationId',
    minWidth: 160,
    cell: (row) => row.installationId,
  },
  {
    id: 'screenshot',
    header: 'Attachment',
    width: 130,
    cell: (row) => (row.screenshot ? <Badge color="green">screenshot</Badge> : '—'),
  },
];

export default function FeedbackSection() {
  const { data, loading, selectedId, select, reload } = useAdmin();
  const [typeFilter, setTypeFilter] = useState<SelectProps.Option>({ label: 'All types', value: 'all' });
  const [screenFilter, setScreenFilter] = useState<SelectProps.Option>({ label: 'All screens', value: 'all' });

  const screenOptions = useMemo<SelectProps.Option[]>(
    () => [
      { label: 'All screens', value: 'all' },
      ...[...new Set(data.feedback.map((row) => row.screen))]
        .filter(Boolean)
        .sort()
        .map((screen) => ({ label: screen, value: screen })),
    ],
    [data.feedback],
  );

  const filtered = useMemo(
    () =>
      data.feedback.filter(
        (row) =>
          (typeFilter.value === 'all' || row.type === typeFilter.value) &&
          (screenFilter.value === 'all' || row.screen === screenFilter.value),
      ),
    [data.feedback, typeFilter, screenFilter],
  );

  const table = useAdminTable(filtered, {
    columns,
    defaultSortingField: 'createdAt',
    empty: <EmptyState>No feedback has been submitted yet.</EmptyState>,
    filteringFunction: (row, text) => {
      const needle = text.toLowerCase();
      return [row.message, row.screen, row.bookTitle, row.installationId, row.type]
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
      loadingText="Loading feedback"
      items={table.items}
      columnDefinitions={table.columnDefinitions}
      trackBy="feedbackId"
      selectionType="single"
      selectedItems={filtered.filter((row) => row.feedbackId === selectedId)}
      onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.feedbackId ?? null)}
      wrapLines={table.wrapLines}
      stripedRows={table.stripedRows}
      pagination={table.paginationNode}
      preferences={table.preferencesNode}
      filter={
        <Grid
          gridDefinition={[
            { colspan: { default: 12, s: 6 } },
            { colspan: { default: 6, s: 3 } },
            { colspan: { default: 6, s: 3 } },
          ]}
        >
          {table.filterNode}
          <Select
            selectedOption={typeFilter}
            onChange={({ detail }) => setTypeFilter(detail.selectedOption)}
            options={[
              { label: 'All types', value: 'all' },
              { label: 'Issues', value: 'issue' },
              { label: 'Suggestions', value: 'suggestion' },
            ]}
          />
          <Select
            selectedOption={screenFilter}
            onChange={({ detail }) => setScreenFilter(detail.selectedOption)}
            options={screenOptions}
          />
        </Grid>
      }
      header={
        <Header
          variant="h1"
          counter={`(${filtered.length})`}
          description="Voluntary reports from the reader and wizard, with the exact screen and build that produced them."
          actions={
            <Button iconName="refresh" onClick={reload}>
              Refresh
            </Button>
          }
        >
          Feedback
        </Header>
      }
    />
  );
}

export function FeedbackPanel({ row }: { row: FeedbackRecord }) {
  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          {
            label: 'Type',
            value: <Badge color={row.type === 'issue' ? 'red' : 'blue'}>{row.type}</Badge>,
          },
          { label: 'Screen', value: row.screen },
          { label: 'Language', value: languageLabel(row.language) },
          { label: 'Book', value: row.bookTitle ?? row.bookId ?? '—' },
          { label: 'Installation', value: row.installationId },
          { label: 'Build', value: `${row.os ?? '—'} · ${row.appVersion ?? '—'}` },
          { label: 'Theme', value: `${row.theme ?? '—'} / ${row.colorMode ?? '—'}` },
          { label: 'Received', value: formatDateTime(row.createdAt) },
        ]}
      />
      <Container header={<Header variant="h2">Message</Header>}>
        <Box variant="p" margin={{ top: 'n' }} nativeAttributes={{ dir: row.language === 'ar' ? 'rtl' : 'ltr' }}>
          {row.message}
        </Box>
      </Container>
      {row.screenshot ? (
        <Container
          header={<Header variant="h2">Screenshot</Header>}
          media={{
            position: 'top',
            height: 260,
            content: (
              <img
                src={row.screenshot}
                alt="Feedback screenshot"
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ),
          }}
        >
          <Box variant="small" color="text-body-secondary">
            Captured on {row.screen} · {row.appVersion ?? 'unknown build'}
          </Box>
        </Container>
      ) : null}
    </SpaceBetween>
  );
}