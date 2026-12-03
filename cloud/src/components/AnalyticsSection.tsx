'use client';

import { useEffect, useState } from 'react';
import { useCollection } from '@cloudscape-design/collection-hooks';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Container from '@cloudscape-design/components/container';
import ContentLayout from '@cloudscape-design/components/content-layout';
import Form from '@cloudscape-design/components/form';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Pagination from '@cloudscape-design/components/pagination';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Table from '@cloudscape-design/components/table';
import TextFilter from '@cloudscape-design/components/text-filter';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Resolver } from 'react-hook-form';
import { CFormField, CInput, CSelect } from 'react-hook-form-cloudscape';
import { adminApi } from '../lib/adminApi';
import { fieldControl as controlOf } from '../lib/formControl';
import { formatNumber } from '../lib/format';
import { customPricingSchema, type CustomPricingFormValues } from '../schemas/adminForms';
import { MODEL_REGISTRY } from '../server/core/modelRegistry';
import type { CostSummary, FunnelSummary, LatencySummaryItem, ModelCostSummaryItem } from '../server/core/cost';
import { useAdmin } from './adminContext';

function formatUsd(value: number): string {
  if (value === 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(6)}`;
  return `$${value.toFixed(4)}`;
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

const MODEL_OPTIONS = MODEL_REGISTRY.map((m) => ({
  label: `${m.model} (${m.provider})`,
  value: m.model,
}));

export default function AnalyticsSection() {
  const { data, mutate, reload } = useAdmin();
  const [savingPricing, setSavingPricing] = useState(false);

  const costSummary: CostSummary = data.summary?.costSummary ?? {
    totalUsd7d: 0,
    totalUsd30d: 0,
    totalUsdAllTime: 0,
    providerReportedUsd: 0,
    estimatedUsd: 0,
    providerReportedCalls: 0,
    estimatedCalls: 0,
    uniqueBooks: 0,
    avgUsdPerBook: 0,
    byTask: { text: 0, image: 0, tts: 0, stt: 0 },
    byModel: [],
  };
  const latencySummary: LatencySummaryItem[] = data.summary?.latencySummary ?? [];
  const funnelSummary: FunnelSummary = data.summary?.funnelSummary ?? {
    sessionStarts: 0,
    generationStarted: 0,
    generationCompleted: 0,
    readerCompleted: 0,
    crashes: 0,
  };

  const {
    items: modelItems,
    filterProps: modelFilterProps,
    collectionProps: modelCollectionProps,
    paginationProps: modelPaginationProps,
  } = useCollection<ModelCostSummaryItem>(costSummary.byModel, {
    filtering: {
      fields: ['model', 'provider'],
    },
    pagination: { pageSize: 15 },
    sorting: { defaultState: { sortingColumn: { sortingField: 'totalUsd' }, isDescending: true } },
  });

  const { control, handleSubmit, reset, watch } = useForm<CustomPricingFormValues>({
    resolver: zodResolver(customPricingSchema) as Resolver<CustomPricingFormValues>,
    defaultValues: {
      model: MODEL_OPTIONS[0]?.value ?? 'qwen4-max',
    },
  });

  const selectedModel = watch('model');
  useEffect(() => {
    const existing = data.config?.customPricing?.[selectedModel];
    reset({
      model: selectedModel,
      inputPerMillionUsd: existing?.inputPerMillionUsd,
      cachedInputPerMillionUsd: existing?.cachedInputPerMillionUsd,
      cacheWritePerMillionUsd: existing?.cacheWritePerMillionUsd,
      outputPerMillionUsd: existing?.outputPerMillionUsd,
      perImageUsd: existing?.perImageUsd,
      perRefImageUsd: existing?.perRefImageUsd,
      audioTokensPerMillionUsd: existing?.audioTokensPerMillionUsd,
      charsPerMillionUsd: existing?.charsPerMillionUsd,
    });
  }, [selectedModel, data.config?.customPricing, reset]);

  const onSavePricing = handleSubmit(async (values) => {
    setSavingPricing(true);
    try {
      const nextPricing = { ...data.config?.customPricing };
      nextPricing[values.model] = {
        ...nextPricing[values.model],
        ...(values.inputPerMillionUsd !== undefined ? { inputPerMillionUsd: values.inputPerMillionUsd } : {}),
        ...(values.cachedInputPerMillionUsd !== undefined ? { cachedInputPerMillionUsd: values.cachedInputPerMillionUsd } : {}),
        ...(values.cacheWritePerMillionUsd !== undefined ? { cacheWritePerMillionUsd: values.cacheWritePerMillionUsd } : {}),
        ...(values.outputPerMillionUsd !== undefined ? { outputPerMillionUsd: values.outputPerMillionUsd } : {}),
        ...(values.perImageUsd !== undefined ? { perImageUsd: values.perImageUsd } : {}),
        ...(values.perRefImageUsd !== undefined ? { perRefImageUsd: values.perRefImageUsd } : {}),
        ...(values.audioTokensPerMillionUsd !== undefined ? { audioTokensPerMillionUsd: values.audioTokensPerMillionUsd } : {}),
        ...(values.charsPerMillionUsd !== undefined ? { charsPerMillionUsd: values.charsPerMillionUsd } : {}),
      };
      await mutate(() => adminApi.saveConfig({ customPricing: nextPricing }), `Saved pricing override for ${values.model}`);
    } finally {
      setSavingPricing(false);
    }
  });

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description="Per-call and per-book USD cost attribution, P50/P95 latency, and alpha funnel telemetry."
          actions={<Button onClick={() => void reload()}>Refresh</Button>}
        >
          Analytics &amp; Unit Costs
        </Header>
      }
    >
      <SpaceBetween size="l">
        <Container header={<Header variant="h2">USD Spend &amp; Unit Economics</Header>}>
          <KeyValuePairs
            columns={4}
            items={[
              { label: '7-Day Spend', value: formatUsd(costSummary.totalUsd7d) },
              { label: '30-Day Spend', value: formatUsd(costSummary.totalUsd30d) },
              { label: 'All-Time Spend', value: formatUsd(costSummary.totalUsdAllTime) },
              {
                label: 'Avg USD / Book',
                value: `${formatUsd(costSummary.avgUsdPerBook)} (${formatNumber(costSummary.uniqueBooks)} books)`,
              },
              {
                label: 'Provider-Reported Spend',
                value: `${formatUsd(costSummary.providerReportedUsd)} (${formatNumber(costSummary.providerReportedCalls)} calls)`,
              },
              {
                label: 'Rate-Card Estimated Spend',
                value: `${formatUsd(costSummary.estimatedUsd)} (${formatNumber(costSummary.estimatedCalls)} calls)`,
              },
              { label: 'Text Tasks', value: formatUsd(costSummary.byTask.text) },
              { label: 'Image Tasks', value: formatUsd(costSummary.byTask.image) },
              { label: 'TTS Tasks', value: formatUsd(costSummary.byTask.tts) },
              { label: 'STT Tasks', value: formatUsd(costSummary.byTask.stt) },
            ]}
          />
        </Container>

        <Container header={<Header variant="h2">Alpha Funnel &amp; Reliability</Header>}>
          <KeyValuePairs
            columns={5}
            items={[
              { label: 'Sessions Started', value: formatNumber(funnelSummary.sessionStarts) },
              { label: 'Generations Started', value: formatNumber(funnelSummary.generationStarted) },
              { label: 'Generations Completed', value: formatNumber(funnelSummary.generationCompleted) },
              { label: 'Books Completed', value: formatNumber(funnelSummary.readerCompleted) },
              { label: 'App Crashes', value: formatNumber(funnelSummary.crashes) },
            ]}
          />
        </Container>

        <Table
          {...modelCollectionProps}
          header={<Header variant="h2" counter={`(${costSummary.byModel.length})`}>Cost &amp; Latency by Model</Header>}
          items={modelItems}
          filter={<TextFilter {...modelFilterProps} filteringPlaceholder="Filter by model or provider" />}
          pagination={<Pagination {...modelPaginationProps} />}
          empty={<Box textAlign="center" color="inherit">No model usage recorded yet.</Box>}
          columnDefinitions={[
            { id: 'model', header: 'Model', cell: (item) => item.model, sortingField: 'model' },
            { id: 'provider', header: 'Provider', cell: (item) => item.provider, sortingField: 'provider' },
            { id: 'calls', header: 'Calls', cell: (item) => formatNumber(item.calls), sortingField: 'calls' },
            { id: 'errors', header: 'Errors', cell: (item) => formatNumber(item.errors), sortingField: 'errors' },
            { id: 'totalUsd', header: 'Total USD', cell: (item) => formatUsd(item.totalUsd), sortingField: 'totalUsd' },
            {
              id: 'costSource',
              header: 'Cost Source',
              cell: (item) =>
                item.costSource === 'provider_reported' ? (
                  <Badge color="green">Provider-reported</Badge>
                ) : item.costSource === 'mixed' ? (
                  <Badge color="blue">Mixed</Badge>
                ) : (
                  <Badge color="grey">Estimated</Badge>
                ),
            },
            { id: 'avgUsdPerCall', header: 'Avg / Call', cell: (item) => formatUsd(item.avgUsdPerCall), sortingField: 'avgUsdPerCall' },
            { id: 'avgLatencyMs', header: 'Avg Latency', cell: (item) => `${formatNumber(item.avgLatencyMs)} ms`, sortingField: 'avgLatencyMs' },
          ]}
        />

        <Table
          header={<Header variant="h2">Latency &amp; Failover by Task</Header>}
          items={latencySummary}
          empty={<Box textAlign="center" color="inherit">No task latency recorded yet.</Box>}
          columnDefinitions={[
            { id: 'task', header: 'Task', cell: (item) => item.task },
            { id: 'count', header: 'Calls', cell: (item) => formatNumber(item.count) },
            { id: 'p50Ms', header: 'P50', cell: (item) => `${formatNumber(item.p50Ms)} ms` },
            { id: 'p95Ms', header: 'P95', cell: (item) => `${formatNumber(item.p95Ms)} ms` },
            { id: 'errorRate', header: 'Error Rate', cell: (item) => formatPct(item.errorRate) },
            { id: 'failoverRate', header: 'Failover Rate', cell: (item) => formatPct(item.failoverRate) },
          ]}
        />

        <form onSubmit={onSavePricing}>
          <Form
            header={<Header variant="h2">Custom Model Pricing Override</Header>}
            actions={
              <Button variant="primary" loading={savingPricing} formAction="submit">
                Save Pricing Override
              </Button>
            }
          >
            <Container>
              <ColumnLayout columns={3}>
                <CFormField name="model" control={controlOf(control)} label="Model">
                  <CSelect name="model" control={controlOf(control)} options={MODEL_OPTIONS} />
                </CFormField>
                <CFormField name="inputPerMillionUsd" control={controlOf(control)} label="Input ($ / 1M tokens)">
                  <CInput name="inputPerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="cachedInputPerMillionUsd" control={controlOf(control)} label="Cached Input ($ / 1M tokens)">
                  <CInput name="cachedInputPerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="cacheWritePerMillionUsd" control={controlOf(control)} label="Cache Write ($ / 1M tokens)">
                  <CInput name="cacheWritePerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="outputPerMillionUsd" control={controlOf(control)} label="Output ($ / 1M tokens)">
                  <CInput name="outputPerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="perImageUsd" control={controlOf(control)} label="Per Image ($)">
                  <CInput name="perImageUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="perRefImageUsd" control={controlOf(control)} label="Per Ref Image ($)">
                  <CInput name="perRefImageUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="audioTokensPerMillionUsd" control={controlOf(control)} label="Audio ($ / 1M tokens)">
                  <CInput name="audioTokensPerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
                <CFormField name="charsPerMillionUsd" control={controlOf(control)} label="TTS ($ / 1M chars)">
                  <CInput name="charsPerMillionUsd" control={controlOf(control)} type="number" step="any" />
                </CFormField>
              </ColumnLayout>
            </Container>
          </Form>
        </form>
      </SpaceBetween>
    </ContentLayout>
  );
}
