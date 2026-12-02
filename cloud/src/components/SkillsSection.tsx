'use client';

import { useState } from 'react';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Cards from '@cloudscape-design/components/cards';
import CollectionPreferences from '@cloudscape-design/components/collection-preferences';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Pagination from '@cloudscape-design/components/pagination';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import Tabs from '@cloudscape-design/components/tabs';
import TextFilter from '@cloudscape-design/components/text-filter';
import { useCollection } from '@cloudscape-design/collection-hooks';
import type { BuiltinSkillConfig, VerifiedReferenceEntry } from '../server/core/types';
import { ageBandLabel, languageLabel, slotLabel } from '../lib/format';
import { useAdmin } from './adminContext';
import { EmptyState, useAdminTable, type AdminTableColumn } from './common';

const skillColumns: ReadonlyArray<AdminTableColumn<BuiltinSkillConfig>> = [
  {
    id: 'name',
    header: 'Skill',
    sortingField: 'name',
    isRowHeader: true,
    minWidth: 240,
    cell: (skill) => (
      <SpaceBetween size="xxs">
        <Box variant="strong">{skill.name}</Box>
        <Box variant="small" color="text-body-secondary">
          {skill.description}
        </Box>
      </SpaceBetween>
    ),
  },
  {
    id: 'appliesTo',
    header: 'Stages',
    width: 220,
    cell: (skill) => (
      <SpaceBetween direction="horizontal" size="xxs">
        {skill.appliesTo.map((scope) => (
          <Badge key={scope} color="blue">
            {slotLabel(scope)}
          </Badge>
        ))}
      </SpaceBetween>
    ),
  },
  {
    id: 'languages',
    header: 'Languages',
    width: 160,
    cell: (skill) => (
      <SpaceBetween direction="horizontal" size="xxs">
        {skill.languages.map((language) => (
          <Badge key={language} color="grey">
            {languageLabel(language)}
          </Badge>
        ))}
      </SpaceBetween>
    ),
  },
  {
    id: 'enabled',
    header: 'State',
    sortingField: 'enabled',
    width: 130,
    cell: (skill) => (
      <StatusIndicator type={skill.enabled ? 'success' : 'stopped'}>
        {skill.enabled ? 'Enabled' : 'Disabled'}
      </StatusIndicator>
    ),
  },
  {
    id: 'id',
    header: 'Skill id',
    sortingField: 'id',
    minWidth: 160,
    cell: (skill) => <Box variant="code">{skill.id}</Box>,
  },
];

export default function SkillsSection() {
  const { data, loading, selectedId, select, openModal, reload } = useAdmin();
  const [activeTab, setActiveTab] = useState('skills');
  const [pageSize, setPageSize] = useState(8);

  const skills = data.config?.builtinSkills ?? [];
  const references = data.config?.verifiedReferences ?? [];

  const skillTable = useAdminTable(skills, {
    columns: skillColumns,
    defaultSortingField: 'name',
    defaultSortingDescending: false,
    empty: <EmptyState>No built-in skills are configured.</EmptyState>,
    filteringFunction: (skill, text) => {
      const needle = text.toLowerCase();
      return [skill.name, skill.description, skill.id, skill.body]
        .some((value) => value.toLowerCase().includes(needle));
    },
  });

  const referenceCollection = useCollection(references, {
    filtering: {
      empty: <EmptyState>No verified references are configured.</EmptyState>,
      noMatch: <EmptyState>No references match the current filter.</EmptyState>,
      filteringFunction: (entry, text) => {
        const needle = text.toLowerCase();
        return [entry.titleEn, entry.titleAr, entry.arabic, entry.english, entry.source, entry.id]
          .some((value) => value.toLowerCase().includes(needle));
      },
    },
    sorting: { defaultState: { sortingColumn: { sortingField: 'titleEn' }, isDescending: false } },
    pagination: { pageSize },
  });

  return (
    <SpaceBetween size="l">
      <Header
        variant="h1"
        description="Server-owned prompt skills and the verbatim dua / hadith library injected into Arabic stories."
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button iconName="refresh" onClick={reload}>
              Refresh
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                activeTab === 'skills'
                  ? openModal({ kind: 'skill', skillId: null })
                  : openModal({ kind: 'reference', referenceId: null })
              }
            >
              {activeTab === 'skills' ? 'Create skill' : 'Create reference'}
            </Button>
          </SpaceBetween>
        }
      >
        Built-in skills &amp; verified references
      </Header>
      <Tabs
        activeTabId={activeTab}
        onChange={({ detail }) => setActiveTab(detail.activeTabId)}
        tabs={[
          {
            id: 'skills',
            label: `Built-in skills (${skills.length})`,
            content: (
              <Table
                {...skillTable.collectionProps}
                variant="full-page"
                stickyHeader
                loading={loading}
                loadingText="Loading built-in skills"
                items={skillTable.items}
                columnDefinitions={skillTable.columnDefinitions}
                trackBy="id"
                selectionType="single"
                selectedItems={skills.filter((skill) => skill.id === selectedId)}
                onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.id ?? null)}
                wrapLines={skillTable.wrapLines}
                stripedRows={skillTable.stripedRows}
                filter={skillTable.filterNode}
                pagination={skillTable.paginationNode}
                preferences={skillTable.preferencesNode}
                header={<Header variant="h2" counter={`(${skills.length})`}>Prompt skills</Header>}
              />
            ),
          },
          {
            id: 'references',
            label: `Verified references (${references.length})`,
            content: (
              <Cards
                {...referenceCollection.collectionProps}
                variant="full-page"
                loading={loading}
                loadingText="Loading verified references"
                items={referenceCollection.items}
                trackBy="id"
                selectionType="single"
                entireCardClickable
                selectedItems={references.filter((entry) => entry.id === selectedId)}
                onSelectionChange={({ detail }) => select(detail.selectedItems[0]?.id ?? null)}
                cardsPerRow={[{ cards: 1 }, { minWidth: 600, cards: 2 }, { minWidth: 1100, cards: 3 }]}
                filter={
                  <TextFilter
                    {...referenceCollection.filterProps}
                    filteringPlaceholder="Search references"
                    filteringAriaLabel="Search references"
                  />
                }
                pagination={<Pagination {...referenceCollection.paginationProps} />}
                preferences={
                  <CollectionPreferences
                    title="Card preferences"
                    confirmLabel="Confirm"
                    cancelLabel="Cancel"
                    preferences={{ pageSize }}
                    onConfirm={({ detail }) => setPageSize(detail.pageSize ?? pageSize)}
                    pageSizePreference={{
                      title: 'Page size',
                      options: [
                        { value: 8, label: '8 cards' },
                        { value: 16, label: '16 cards' },
                        { value: 32, label: '32 cards' },
                      ],
                    }}
                  />
                }
                cardDefinition={{
                  header: (entry) => (
                    <SpaceBetween size="xxs">
                      <Box variant="strong">{entry.titleEn}</Box>
                      <SpaceBetween direction="horizontal" size="xs">
                        <Badge color={entry.category === 'dua' ? 'green' : 'blue'}>{entry.category}</Badge>
                        <Box variant="small" color="text-body-secondary" nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
                          {entry.titleAr}
                        </Box>
                      </SpaceBetween>
                    </SpaceBetween>
                  ),
                  sections: [
                    {
                      id: 'arabic',
                      header: 'Arabic (verbatim)',
                      content: (entry) => (
                        <Box variant="p" fontSize="heading-s" margin={{ top: 'n' }} nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
                          {entry.arabic}
                        </Box>
                      ),
                    },
                    {
                      id: 'english',
                      header: 'English',
                      content: (entry) => entry.english,
                    },
                    {
                      id: 'source',
                      header: 'Source',
                      content: (entry) => entry.source,
                    },
                    {
                      id: 'audience',
                      header: 'Audience',
                      content: (entry) => (
                        <SpaceBetween direction="horizontal" size="xxs">
                          {entry.ageBands.map((band) => (
                            <Badge key={band} color="grey">
                              {ageBandLabel(band)}
                            </Badge>
                          ))}
                          {entry.tags.map((tag) => (
                            <Badge key={tag} color="blue">
                              {tag}
                            </Badge>
                          ))}
                        </SpaceBetween>
                      ),
                    },
                    {
                      id: 'state',
                      header: 'State',
                      content: (entry) => (
                        <StatusIndicator type={entry.enabled ? 'success' : 'stopped'}>
                          {entry.enabled ? 'Enabled' : 'Disabled'}
                        </StatusIndicator>
                      ),
                    },
                  ],
                }}
                header={<Header variant="h2" counter={`(${references.length})`}>Dua &amp; hadith library</Header>}
              />
            ),
          },
        ]}
      />
    </SpaceBetween>
  );
}

export function SkillPanel({ skill }: { skill: BuiltinSkillConfig }) {
  const { openModal } = useAdmin();
  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          {
            label: 'State',
            value: (
              <StatusIndicator type={skill.enabled ? 'success' : 'stopped'}>
                {skill.enabled ? 'Enabled' : 'Disabled'}
              </StatusIndicator>
            ),
          },
          { label: 'Skill id', value: skill.id },
          { label: 'Stages', value: skill.appliesTo.map(slotLabel).join(', ') },
          { label: 'Languages', value: skill.languages.map(languageLabel).join(', ') },
        ]}
      />
      <Container header={<Header variant="h2">Instructions</Header>}>
        <Box
          variant="pre"
          fontSize="body-s"
          margin={{ top: 'n' }}
          nativeAttributes={
            skill.languages.length === 1 && skill.languages[0] === 'ar'
              ? { dir: 'rtl', lang: 'ar' }
              : undefined
          }
        >
          {skill.body}
        </Box>
      </Container>
      <Button variant="primary" onClick={() => openModal({ kind: 'skill', skillId: skill.id })}>
        Edit skill
      </Button>
    </SpaceBetween>
  );
}

export function ReferencePanel({ entry }: { entry: VerifiedReferenceEntry }) {
  const { openModal } = useAdmin();
  return (
    <SpaceBetween size="l">
      <KeyValuePairs
        columns={1}
        items={[
          { label: 'Category', value: <Badge color={entry.category === 'dua' ? 'green' : 'blue'}>{entry.category}</Badge> },
          { label: 'Reference id', value: entry.id },
          { label: 'English title', value: entry.titleEn },
          { label: 'Source', value: entry.source },
          { label: 'Age bands', value: entry.ageBands.map(ageBandLabel).join(', ') },
          { label: 'Tags', value: entry.tags.length ? entry.tags.join(', ') : '—' },
          {
            label: 'State',
            value: (
              <StatusIndicator type={entry.enabled ? 'success' : 'stopped'}>
                {entry.enabled ? 'Enabled' : 'Disabled'}
              </StatusIndicator>
            ),
          },
        ]}
      />
      <Container header={<Header variant="h2">Arabic (verbatim)</Header>}>
        <Box variant="p" fontSize="heading-s" margin={{ top: 'n' }} nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
          {entry.arabic}
        </Box>
      </Container>
      <Container header={<Header variant="h2">English</Header>}>
        <Box variant="p" margin={{ top: 'n' }}>
          {entry.english}
        </Box>
      </Container>
      <Button variant="primary" onClick={() => openModal({ kind: 'reference', referenceId: entry.id })}>
        Edit reference
      </Button>
    </SpaceBetween>
  );
}