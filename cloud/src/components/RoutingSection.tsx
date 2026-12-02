'use client';

import { useEffect, useMemo, useState } from 'react';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Container from '@cloudscape-design/components/container';
import ExpandableSection from '@cloudscape-design/components/expandable-section';
import Form from '@cloudscape-design/components/form';
import Grid from '@cloudscape-design/components/grid';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import type { MultiselectProps } from '@cloudscape-design/components/multiselect';
import type { SelectProps } from '@cloudscape-design/components/select';
import { zodResolver } from '@hookform/resolvers/zod';
import { useWatch, type Control, type UseFormSetValue } from 'react-hook-form';
import { useForm } from 'react-hook-form';
import {
  CAttributeEditor,
  CFormField,
  CInput,
  CMultiselect,
  CSelect,
  CToggle,
} from 'react-hook-form-cloudscape';
import { adminApi, errorMessage, type RouteTestResult } from '../lib/adminApi';
import { fieldControl as toFieldControl } from '../lib/formControl';
import { formatDuration, slotLabel } from '../lib/format';
import { MODEL_REGISTRY, isModelCompatibleForSlot, modelsForSlot } from '../server/core/modelRegistry';
import type { AiCapabilities, AiProvider, RouteSlot, ServerConfig } from '../server/core/types';
import {
  AI_PROVIDERS,
  MAX_ROUTE_FALLBACKS,
  ROUTE_SLOTS,
  aiRoutingFormSchema,
  type AiRoutingFormInput,
  type AiRoutingFormValues,
} from '../schemas/adminForms';
import { useAdmin } from './adminContext';
import { EmptyState } from './common';

const PROVIDER_LABELS: Record<AiProvider, string> = {
  alibaba: 'Alibaba Token Plan', gemini: 'Google Gemini', bedrock: 'AWS Bedrock',
  bfl: 'Black Forest Labs (BFL)', recraft: 'Recraft', inworld: 'Inworld TTS',
};

const PROVIDER_OPTIONS: ReadonlyArray<SelectProps.Option> = AI_PROVIDERS.map((provider) => ({
  label: PROVIDER_LABELS[provider], value: provider,
}));

const CAPABILITIES: ReadonlyArray<{ name: keyof AiCapabilities; label: string; hint: string }> = [
  { name: 'canGenerateStories', label: 'Generate stories', hint: 'Outline, story, safety and skill compile calls.' },
  { name: 'canGenerateImages', label: 'Generate images', hint: 'Cover art and page illustrations.' },
  { name: 'canRegenerateImages', label: 'Redraw illustrations', hint: 'Single-page regeneration from the reader.' },
  { name: 'canUseReadAloud', label: 'Read aloud', hint: 'Narration audio for every spread.' },
  { name: 'canPreviewVoices', label: 'Preview voices', hint: 'Short voice samples in app settings.' },
  { name: 'canTranscribeVoice', label: 'Voice input', hint: 'Speech-to-text in the story wizard.' },
  { name: 'developerModeEnabled', label: 'Developer mode', hint: 'Diagnostics and raw prompt tooling for every install.' },
];

type TestState = RouteTestResult | 'loading';

function toFormValues(config: ServerConfig): AiRoutingFormInput {
  return {
    routing: {
      ...config.routing,
      bedrockRegion: config.routing.bedrockRegion ?? '',
      bflBaseUrl: config.routing.bflBaseUrl ?? '',
      recraftBaseUrl: config.routing.recraftBaseUrl ?? '',
      inworldBaseUrl: config.routing.inworldBaseUrl ?? '',
      geminiThinkingBudget: String(config.routing.geminiThinkingBudget ?? 0),
      fallbacks: Object.fromEntries(
        ROUTE_SLOTS.map((slot) => [slot, config.routing.fallbacks?.[slot] ?? []]),
      ) as AiRoutingFormInput['routing']['fallbacks'],
    },
    capabilities: { ...config.capabilities },
    maxPages: String(config.policy.maxPages),
  };
}

export default function RoutingSection() {
  const { data, mutate } = useAdmin();
  const config = data.config;
  const providerCredentials = data.providerCredentials;
  const [tests, setTests] = useState<Record<string, TestState>>({});

  const { control, handleSubmit, reset, setValue, formState } = useForm<
    AiRoutingFormInput,
    unknown,
    AiRoutingFormValues
  >({
    resolver: zodResolver(aiRoutingFormSchema),
    defaultValues: config ? toFormValues(config) : undefined,
    mode: 'onBlur',
  });

  const version = config?.version;
  useEffect(() => {
    if (config) reset(toFormValues(config));
    // Only re-seed when the saved config version changes, never on unrelated reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, reset]);

  // Zod transforms string inputs into numbers, so RHF's transformed-values generic differs from
  // the field-values generic. The control object itself is identical at runtime.
  const fieldControl = toFieldControl(control);

  const allowedModels = useWatch({ control, name: 'routing.allowedModels' }) ?? [];

  const modelOptions = useMemo<MultiselectProps.Options>(() => {
    const custom = allowedModels.filter(
      (model) => !MODEL_REGISTRY.some((entry) => entry.model === model),
    );
    return [
      ...AI_PROVIDERS.map((provider) => ({
        label: PROVIDER_LABELS[provider],
        options: MODEL_REGISTRY.filter((entry) => entry.provider === provider).map((entry) => ({
          label: entry.model,
          value: entry.model,
        })),
      })),
      ...(custom.length
        ? [{ label: 'Custom models', options: custom.map((model) => ({ label: model, value: model })) }]
        : []),
    ];
  }, [allowedModels]);

  const runTest = async (key: string, provider: AiProvider, model?: string) => {
    setTests((current) => ({ ...current, [key]: 'loading' }));
    try {
      const result = await adminApi.testRoute({ provider, ...(model ? { model } : {}) });
      setTests((current) => ({ ...current, [key]: result }));
    } catch (error) {
      setTests((current) => ({
        ...current,
        [key]: { ok: false, provider, status: 0, durationMs: 0, message: errorMessage(error) },
      }));
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    await mutate(
      () =>
        adminApi.saveConfig({
          routing: values.routing,
          capabilities: values.capabilities,
          policy: { maxPages: values.maxPages },
        }),
      'AI routing, capabilities and safety policy saved',
    );
  });

  if (!config) {
    return <EmptyState>Loading the server configuration…</EmptyState>;
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <Form
        variant="full-page"
        errorText={
          formState.isSubmitted && Object.keys(formState.errors).length > 0
            ? 'Resolve the highlighted fields before saving.'
            : undefined
        }
        errorIconAriaLabel="Validation error"
        header={
          <Header
            variant="h1"
            description={`Configuration version ${config.version}. Every install picks up changes on its next config refresh.`}
          >
            AI routing &amp; capabilities
          </Header>
        }
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="primary" formAction="submit" loading={formState.isSubmitting}>
              Save changes
            </Button>
            <Button onClick={() => reset(toFormValues(config))} disabled={formState.isSubmitting}>
              Reset
            </Button>
          </SpaceBetween>
        }
      >
        <SpaceBetween size="l">
          <Container
            header={
              <Header variant="h2" description="Provider keys stay in the deployed server environment; only endpoints and regions are editable here.">
                Provider endpoints
              </Header>
            }
          >
            <ColumnLayout columns={2} variant="text-grid">
              {AI_PROVIDERS.map((provider) => (
                <ProviderEndpoint
                  key={provider}
                  provider={provider}
                  control={fieldControl}
                  credential={providerCredentials[provider]}
                  testState={tests[provider]}
                  onTest={() => runTest(provider, provider)}
                />
              ))}
              <SpaceBetween size="xs">
                <CFormField label="Bedrock region" name="routing.bedrockRegion" control={fieldControl}>
                  <CInput control={fieldControl} name="routing.bedrockRegion" placeholder="eu-central-1" />
                </CFormField>
                <SpaceBetween direction="horizontal" size="xs">
                  <StatusIndicator type={providerCredentials.bedrock ? 'success' : 'stopped'}>
                    {providerCredentials.bedrock ? 'Credential configured' : 'Credential missing'}
                  </StatusIndicator>
                  <Button onClick={() => runTest('bedrock', 'bedrock')} loading={tests.bedrock === 'loading'}>
                    Test connection
                  </Button>
                  <TestResult state={tests.bedrock} />
                </SpaceBetween>
              </SpaceBetween>
            </ColumnLayout>
          </Container>

          <Container
            header={
              <Header variant="h2" description="The primary provider and model used for each generation task.">
                Primary routes
              </Header>
            }
          >
            <SpaceBetween size="m">
              {ROUTE_SLOTS.map((slot) => (
                <RouteSlotRow
                  key={slot}
                  slot={slot}
                  control={fieldControl}
                  setValue={setValue}
                  allowedModels={allowedModels}
                  testState={tests[slot]}
                  onTest={(provider, model) => runTest(slot, provider, model)}
                />
              ))}
            </SpaceBetween>
          </Container>

          <Container
            header={
              <Header
                variant="h2"
                description={`Ordered backups tried only when the primary route fails in a retryable way. Up to ${MAX_ROUTE_FALLBACKS} per task.`}
              >
                Fallback routes
              </Header>
            }
          >
            <SpaceBetween size="s">
              {ROUTE_SLOTS.map((slot) => (
                <FallbackEditor key={slot} slot={slot} control={fieldControl} allowedModels={allowedModels} />
              ))}
            </SpaceBetween>
          </Container>

          <Container header={<Header variant="h2">Model allowlist &amp; thinking budget</Header>}>
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField
                label="Allowed models"
                name="routing.allowedModels"
                control={fieldControl}
                constraintText="Only allowlisted models can be selected for any route."
              >
                <CMultiselect
                  control={fieldControl}
                  name="routing.allowedModels"
                  options={modelOptions}
                  placeholder="Select models"
                />
              </CFormField>
              <CFormField
                label="Gemini thinking budget"
                name="routing.geminiThinkingBudget"
                control={fieldControl}
                constraintText="-1 uses the dynamic default, 0 disables thinking, 1–24576 sets an explicit budget."
              >
                <CInput control={fieldControl} name="routing.geminiThinkingBudget" type="number" />
              </CFormField>
            </ColumnLayout>
          </Container>

          <Container
            header={
              <Header variant="h2" description="Global entitlements. Activation groups may override these per install.">
                Global capabilities
              </Header>
            }
          >
            <ColumnLayout columns={2} variant="text-grid">
              {CAPABILITIES.map((capability) => (
                <CFormField
                  key={capability.name}
                  label={capability.label}
                  description={capability.hint}
                  name={`capabilities.${capability.name}`}
                  control={fieldControl}
                >
                  <CToggle control={fieldControl} name={`capabilities.${capability.name}`}>
                    Enabled
                  </CToggle>
                </CFormField>
              ))}
            </ColumnLayout>
          </Container>

          <Container header={<Header variant="h2">Safety policy</Header>}>
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField
                label="Max pages per book"
                name="maxPages"
                control={fieldControl}
                constraintText="Hard ceiling enforced on every generation request (1–25)."
              >
                <CInput control={fieldControl} name="maxPages" type="number" />
              </CFormField>
            </ColumnLayout>
          </Container>
        </SpaceBetween>
      </Form>
    </form>
  );
}

function ProviderEndpoint({
  provider,
  control,
  credential,
  testState,
  onTest,
}: {
  provider: AiProvider;
  control: Control<AiRoutingFormInput>;
  credential: boolean;
  testState?: TestState;
  onTest: () => void;
}) {
  const name =
    provider === 'alibaba' ? 'routing.alibabaBaseUrl' :
    provider === 'gemini' ? 'routing.geminiBaseUrl' :
    provider === 'bfl' ? 'routing.bflBaseUrl' :
    provider === 'recraft' ? 'routing.recraftBaseUrl' :
    provider === 'inworld' ? 'routing.inworldBaseUrl' : null;

  if (!name) return null;

  return (
    <SpaceBetween size="xs">
      <CFormField label={PROVIDER_LABELS[provider] + ' base URL'} name={name} control={control}>
        <CInput control={control} name={name} type="url" inputMode="url" />
      </CFormField>
      <SpaceBetween direction="horizontal" size="xs">
        <StatusIndicator type={credential ? 'success' : 'stopped'}>
          {credential ? 'Credential configured' : 'Credential missing'}
        </StatusIndicator>
        <Button onClick={onTest} loading={testState === 'loading'}>Test connection</Button>
        <TestResult state={testState} />
      </SpaceBetween>
    </SpaceBetween>
  );
}

function TestResult({ state }: { state?: TestState }) {
  if (!state) return null;
  if (state === 'loading') return <StatusIndicator type="loading">Testing</StatusIndicator>;
  return (
    <StatusIndicator type={state.ok ? 'success' : 'error'}>
      {state.ok
        ? `Reachable · ${formatDuration(state.durationMs)}`
        : state.message || `Failed (HTTP ${state.status})`}
    </StatusIndicator>
  );
}

function RouteSlotRow({
  slot,
  control,
  setValue,
  allowedModels,
  testState,
  onTest,
}: {
  slot: RouteSlot;
  control: Control<AiRoutingFormInput>;
  setValue: UseFormSetValue<AiRoutingFormInput>;
  allowedModels: readonly string[];
  testState?: TestState;
  onTest: (provider: AiProvider, model: string) => void;
}) {
  const providerField = `routing.${slot}Provider` as const;
  const modelField = `routing.${slot}Model` as const;
  const provider = (useWatch({ control, name: providerField }) ?? 'alibaba') as AiProvider;
  const model = (useWatch({ control, name: modelField }) ?? '') as string;
  const options = modelsForSlot(provider, slot, allowedModels);

  useEffect(() => {
    if (model && !isModelCompatibleForSlot(provider, model, slot) && options[0]) {
      setValue(modelField, options[0], { shouldValidate: false });
    }
  }, [provider, model, slot, options, modelField, setValue]);

  return (
    <Grid
      gridDefinition={[
        { colspan: { default: 12, m: 3 } },
        { colspan: { default: 12, m: 4 } },
        { colspan: { default: 12, m: 5 } },
      ]}
    >
      <Box variant="awsui-key-label" margin={{ top: 's' }}>
        {slotLabel(slot)}
      </Box>
      <CFormField label="Provider" name={providerField} control={control}>
        <CSelect control={control} name={providerField} options={PROVIDER_OPTIONS} />
      </CFormField>
      <SpaceBetween size="xs">
        <CFormField label="Model" name={modelField} control={control}>
          <CSelect
            control={control}
            name={modelField}
            options={options.map((entry) => ({ label: entry, value: entry }))}
            placeholder={options.length ? 'Select a model' : 'No compatible model allowlisted'}
          />
        </CFormField>
        <SpaceBetween direction="horizontal" size="xs">
          <Button onClick={() => onTest(provider, model)} loading={testState === 'loading'} disabled={!model}>
            Test route
          </Button>
          <TestResult state={testState} />
        </SpaceBetween>
      </SpaceBetween>
    </Grid>
  );
}

function FallbackEditor({
  slot,
  control,
  allowedModels,
}: {
  slot: RouteSlot;
  control: Control<AiRoutingFormInput>;
  allowedModels: readonly string[];
}) {
  const path = `routing.fallbacks.${slot}` as const;
  const items = useWatch({ control, name: path }) ?? [];

  return (
    <ExpandableSection
      variant="footer"
      headerText={`${slotLabel(slot)} (${items.length})`}
    >
      <CAttributeEditor
        control={control}
        name={path}
        addButtonText="Add fallback"
        removeButtonText="Remove"
        empty="No fallbacks — the primary route is the only attempt."
        disableAddButton={items.length >= MAX_ROUTE_FALLBACKS}
        definition={[
          {
            label: 'Provider',
            key: 'provider',
            control: (_item, index) => (
              <CSelect
                control={control}
                name={`routing.fallbacks.${slot}.${index}.provider`}
                options={PROVIDER_OPTIONS}
              />
            ),
          },
          {
            label: 'Model',
            key: 'model',
            control: (item, index) => {
              const candidateProvider = (item?.provider ?? 'alibaba') as AiProvider;
              return (
                <CSelect
                  control={control}
                  name={`routing.fallbacks.${slot}.${index}.model`}
                  options={modelsForSlot(candidateProvider, slot, allowedModels).map((entry) => ({
                    label: entry,
                    value: entry,
                  }))}
                />
              );
            },
          },
        ]}
      />
    </ExpandableSection>
  );
}