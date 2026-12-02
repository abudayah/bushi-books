'use client';

import { useMemo } from 'react';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Container from '@cloudscape-design/components/container';
import ExpandableSection from '@cloudscape-design/components/expandable-section';
import Form from '@cloudscape-design/components/form';
import Header from '@cloudscape-design/components/header';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Modal from '@cloudscape-design/components/modal';
import SpaceBetween from '@cloudscape-design/components/space-between';
import type { SelectProps } from '@cloudscape-design/components/select';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import {
  CFormField,
  CInput,
  CMultiselect,
  CSelect,
  CTextarea,
  CToggle,
} from 'react-hook-form-cloudscape';
import { adminApi } from '../lib/adminApi';
import { fieldControl as toFieldControl } from '../lib/formControl';
import { formatDateTime } from '../lib/format';
import type { AiCapabilities, BuiltinSkillConfig, VerifiedReferenceEntry } from '../server/core/types';
import {
  AGE_BANDS,
  BOOK_LANGUAGES,
  SKILL_SCOPES,
  activationGroupSchema,
  builtinSkillSchema,
  installationSchema,
  issueCodeSchema,
  verifiedReferenceSchema,
  type ActivationGroupInput,
  type ActivationGroupValues,
  type BuiltinSkillInput,
  type BuiltinSkillValues,
  type InstallationInput,
  type InstallationValues,
  type IssueCodeInput,
  type IssueCodeValues,
  type VerifiedReferenceInput,
  type VerifiedReferenceValues,
} from '../schemas/adminForms';
import { useAdmin } from './adminContext';
import { CodeValue, EmptyState } from './common';

const MODE_OPTIONS: ReadonlyArray<SelectProps.Option> = [
  { label: 'Family', value: 'family' },
  { label: 'Teacher', value: 'teacher' },
];

const SCOPE_OPTIONS = SKILL_SCOPES.map((scope) => ({ label: scope, value: scope }));
const LANGUAGE_OPTIONS = BOOK_LANGUAGES.map((language) => ({
  label: language === 'ar' ? 'Arabic' : 'English',
  value: language,
}));
const AGE_OPTIONS = AGE_BANDS.map((band) => ({ label: band, value: band }));
const CATEGORY_OPTIONS: ReadonlyArray<SelectProps.Option> = [
  { label: 'Dua', value: 'dua' },
  { label: 'Hadith', value: 'hadith' },
];

const CAPABILITY_FIELDS: ReadonlyArray<{ name: keyof AiCapabilities; label: string }> = [
  { name: 'canGenerateStories', label: 'Generate stories' },
  { name: 'canGenerateImages', label: 'Generate images' },
  { name: 'canRegenerateImages', label: 'Redraw illustrations' },
  { name: 'canUseReadAloud', label: 'Read aloud' },
  { name: 'canPreviewVoices', label: 'Preview voices' },
  { name: 'canTranscribeVoice', label: 'Voice input' },
  { name: 'developerModeEnabled', label: 'Developer mode' },
];

function baseCapabilities(capabilities?: Partial<AiCapabilities> | null): AiCapabilities {
  return {
    canGenerateStories: capabilities?.canGenerateStories ?? true,
    canTranscribeVoice: capabilities?.canTranscribeVoice ?? true,
    canGenerateImages: capabilities?.canGenerateImages ?? true,
    canRegenerateImages: capabilities?.canRegenerateImages ?? true,
    canUseReadAloud: capabilities?.canUseReadAloud ?? true,
    canPreviewVoices: capabilities?.canPreviewVoices ?? true,
    developerModeEnabled: capabilities?.developerModeEnabled ?? false,
  };
}

function ModalFooter({
  formId,
  submitLabel,
  loading,
}: {
  formId: string;
  submitLabel: string;
  loading: boolean;
}) {
  const { closeModal } = useAdmin();
  return (
    <Box float="right">
      <SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={closeModal} disabled={loading}>
          Cancel
        </Button>
        <Button variant="primary" form={formId} formAction="submit" loading={loading}>
          {submitLabel}
        </Button>
      </SpaceBetween>
    </Box>
  );
}

function FormError({ show }: { show: boolean }) {
  return show ? (
    <Box color="text-status-error">Resolve the highlighted fields before saving.</Box>
  ) : null;
}

export default function AdminModals() {
  const { modal } = useAdmin();
  if (!modal) return null;
  switch (modal.kind) {
    case 'issueCode':
      return <IssueCodeModal />;
    case 'group':
      return <GroupModal groupId={modal.groupId} />;
    case 'installation':
      return <InstallationModal installationId={modal.installationId} />;
    case 'skill':
      return <SkillModal skillId={modal.skillId} />;
    case 'reference':
      return <ReferenceModal referenceId={modal.referenceId} />;
    case 'issuedCode':
      return <IssuedCodeModal issued={modal.issued} label={modal.label} />;
    default:
      return null;
  }
}

function IssueCodeModal() {
  const { closeModal, mutate, openModal } = useAdmin();
  const { control, handleSubmit, formState } = useForm<IssueCodeInput, unknown, IssueCodeValues>({
    resolver: zodResolver(issueCodeSchema),
    defaultValues: { label: '', mode: 'family', dailyBookLimit: '3', dailySecondaryLimit: '30' },
    mode: 'onBlur',
  });

  const fields = toFieldControl(control);

  const onSubmit = handleSubmit(async (values) => {
    const issued = await mutate(() => adminApi.issueCode(values), 'Activation code issued');
    if (issued) openModal({ kind: 'issuedCode', issued, label: values.label });
  });

  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="medium"
      header={<Header variant="h1">Issue activation code</Header>}
      footer={
        <ModalFooter formId="issue-code-form" submitLabel="Issue code" loading={formState.isSubmitting} />
      }
    >
      <form id="issue-code-form" onSubmit={onSubmit} noValidate>
        <Form errorIconAriaLabel="Validation error">
          <SpaceBetween size="l">
            <Box color="text-body-secondary">
              A new entitlement group is created with this code. Every device that redeems it shares
              the same daily allowance.
            </Box>
            <CFormField label="Label" name="label" control={fields} constraintText="Shown to you only, e.g. “Al Noor family — pilot”."
            >
              <CInput control={fields} name="label" placeholder="Family or classroom name" />
            </CFormField>
            <ColumnLayout columns={3} variant="text-grid">
              <CFormField label="Mode" name="mode" control={fields}>
                <CSelect control={fields} name="mode" options={MODE_OPTIONS} />
              </CFormField>
              <CFormField label="Daily book limit" name="dailyBookLimit" control={fields} constraintText="0–1000">
                <CInput control={fields} name="dailyBookLimit" type="number" />
              </CFormField>
              <CFormField
                label="Daily secondary limit"
                name="dailySecondaryLimit"
                control={fields}
                constraintText="Redraws, narration, skill compiles. 0–5000"
              >
                <CInput control={fields} name="dailySecondaryLimit" type="number" />
              </CFormField>
            </ColumnLayout>
            <FormError show={formState.isSubmitted && Object.keys(formState.errors).length > 0} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  );
}

function IssuedCodeModal({
  issued,
  label,
}: {
  issued: { code: string; codePreview: string; activationGroupId: string; createdAt: string };
  label: string;
}) {
  const { closeModal } = useAdmin();
  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="medium"
      header={<Header variant="h1">Activation code ready</Header>}
      footer={
        <Box float="right">
          <Button variant="primary" onClick={closeModal}>
            Done
          </Button>
        </Box>
      }
    >
      <SpaceBetween size="l">
        <Box color="text-status-warning">
          This is the only time the full code is shown. Copy it now and share it with the family or
          teacher — the server stores a hash only.
        </Box>
        <Container header={<Header variant="h2">{label}</Header>}>
          <SpaceBetween size="m">
            <CodeValue code={issued.code} />
            <KeyValuePairs
              columns={2}
              items={[
                { label: 'Preview', value: issued.codePreview },
                { label: 'Entitlement group', value: issued.activationGroupId },
                { label: 'Created', value: formatDateTime(issued.createdAt) },
              ]}
            />
          </SpaceBetween>
        </Container>
      </SpaceBetween>
    </Modal>
  );
}

function GroupModal({ groupId }: { groupId: string }) {
  const { data, closeModal, mutate } = useAdmin();
  const group = data.summary?.groups.list.find((entry) => entry.activationGroupId === groupId);
  const defaults = useMemo<ActivationGroupInput>(
    () => ({
      label: group?.label ?? '',
      dailyBookLimit: String(group?.dailyBookLimit ?? 3),
      dailySecondaryLimit: String(group?.dailySecondaryLimit ?? 30),
      redemptionsPaused: group?.redemptionsPaused ?? false,
      developerModeEnabled: group?.developerModeEnabled ?? false,
      revoked: group?.revoked ?? false,
      overrideCapabilities: Object.keys(group?.capabilities ?? {}).length > 0,
      capabilities: baseCapabilities({ ...data.config?.capabilities, ...group?.capabilities }),
    }),
    [group, data.config],
  );

  const { control, handleSubmit, formState } = useForm<
    ActivationGroupInput,
    unknown,
    ActivationGroupValues
  >({ resolver: zodResolver(activationGroupSchema), defaultValues: defaults, mode: 'onBlur' });

  const fields = toFieldControl(control);

  const override = useWatch({ control, name: 'overrideCapabilities' });

  if (!group) {
    return (
      <Modal visible onDismiss={closeModal} header={<Header variant="h1">Activation group</Header>}>
        <EmptyState>This group is no longer available. Refresh the console.</EmptyState>
      </Modal>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    const updated = await mutate(
      () =>
        adminApi.updateGroup(groupId, {
          label: values.label,
          dailyBookLimit: values.dailyBookLimit,
          dailySecondaryLimit: values.dailySecondaryLimit,
          redemptionsPaused: values.redemptionsPaused,
          developerModeEnabled: values.developerModeEnabled,
          revoked: values.revoked,
          capabilities: values.overrideCapabilities ? values.capabilities : {},
        }),
      'Activation group updated',
    );
    if (updated) closeModal();
  });

  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="large"
      header={<Header variant="h1">Edit activation group</Header>}
      footer={
        <ModalFooter formId="group-form" submitLabel="Save group" loading={formState.isSubmitting} />
      }
    >
      <form id="group-form" onSubmit={onSubmit} noValidate>
        <Form errorIconAriaLabel="Validation error">
          <SpaceBetween size="l">
            <CFormField label="Label" name="label" control={fields}>
              <CInput control={fields} name="label" />
            </CFormField>
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField label="Daily book limit" name="dailyBookLimit" control={fields} constraintText="0–1000, shared by every device in the group.">
                <CInput control={fields} name="dailyBookLimit" type="number" />
              </CFormField>
              <CFormField label="Daily secondary limit" name="dailySecondaryLimit" control={fields} constraintText="0–5000 redraws, narration and skill compiles.">
                <CInput control={fields} name="dailySecondaryLimit" type="number" />
              </CFormField>
            </ColumnLayout>
            <ColumnLayout columns={3} variant="text-grid">
              <CFormField label="Redemptions" name="redemptionsPaused" control={fields}>
                <CToggle control={fields} name="redemptionsPaused">
                  Paused
                </CToggle>
              </CFormField>
              <CFormField label="Developer mode" name="developerModeEnabled" control={fields}>
                <CToggle control={fields} name="developerModeEnabled">
                  Enabled
                </CToggle>
              </CFormField>
              <CFormField label="Entitlement" name="revoked" control={fields}>
                <CToggle control={fields} name="revoked">
                  Revoked
                </CToggle>
              </CFormField>
            </ColumnLayout>
            <ExpandableSection
              variant="footer"
              headerText="Capability overrides"
              headerDescription="Leave off to inherit the global capabilities."
            >
              <SpaceBetween size="m">
                <CFormField label="Override global capabilities" name="overrideCapabilities" control={fields}>
                  <CToggle control={fields} name="overrideCapabilities">
                    Use per-group capabilities
                  </CToggle>
                </CFormField>
                {override ? (
                  <ColumnLayout columns={2} variant="text-grid">
                    {CAPABILITY_FIELDS.map((field) => (
                      <CFormField
                        key={field.name}
                        label={field.label}
                        name={`capabilities.${field.name}`}
                        control={fields}
                      >
                        <CToggle control={fields} name={`capabilities.${field.name}`}>
                          Enabled
                        </CToggle>
                      </CFormField>
                    ))}
                  </ColumnLayout>
                ) : null}
              </SpaceBetween>
            </ExpandableSection>
            <FormError show={formState.isSubmitted && Object.keys(formState.errors).length > 0} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  );
}

function InstallationModal({ installationId }: { installationId: string }) {
  const { data, closeModal, mutate } = useAdmin();
  const installation = useMemo(() => {
    for (const group of data.summary?.groups.list ?? []) {
      const found = group.installations.find((entry) => entry.installationId === installationId);
      if (found) return { installation: found, group };
    }
    return null;
  }, [data.summary, installationId]);

  const defaults = useMemo<InstallationInput>(
    () => ({
      label: installation?.installation.label ?? '',
      displayName: installation?.installation.displayName ?? '',
      email: installation?.installation.email ?? '',
      mode: installation?.installation.mode ?? 'family',
      dailyBookLimit: String(installation?.installation.dailyBookLimit ?? 3),
      dailySecondaryLimit: String(installation?.installation.dailySecondaryLimit ?? 30),
      revoked: installation?.installation.revoked ?? false,
      developerModeEnabled:
        installation?.installation.developerModeEnabled ??
        installation?.group.developerModeEnabled ??
        false,
    }),
    [installation],
  );

  const { control, handleSubmit, formState } = useForm<
    InstallationInput,
    unknown,
    InstallationValues
  >({ resolver: zodResolver(installationSchema), defaultValues: defaults, mode: 'onBlur' });

  const fields = toFieldControl(control);

  if (!installation) {
    return (
      <Modal visible onDismiss={closeModal} header={<Header variant="h1">Installation</Header>}>
        <EmptyState>This installation is no longer available. Refresh the console.</EmptyState>
      </Modal>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    const updated = await mutate(
      () =>
        adminApi.updateInstallation(installationId, {
          label: values.label,
          displayName: values.displayName,
          ...(values.email ? { email: values.email } : {}),
          mode: values.mode,
          dailyBookLimit: values.dailyBookLimit,
          dailySecondaryLimit: values.dailySecondaryLimit,
          revoked: values.revoked,
          developerModeEnabled: values.developerModeEnabled,
        }),
      'Installation updated',
    );
    if (updated) closeModal();
  });

  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="large"
      header={
        <Header variant="h1" description={installation.group.label}>
          Edit installation
        </Header>
      }
      footer={
        <ModalFooter
          formId="installation-form"
          submitLabel="Save installation"
          loading={formState.isSubmitting}
        />
      }
    >
      <form id="installation-form" onSubmit={onSubmit} noValidate>
        <Form errorIconAriaLabel="Validation error">
          <SpaceBetween size="l">
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField label="Label" name="label" control={fields}>
                <CInput control={fields} name="label" />
              </CFormField>
              <CFormField label="Display name" name="displayName" control={fields} constraintText="Shown inside the app.">
                <CInput control={fields} name="displayName" />
              </CFormField>
              <CFormField label="Contact email" name="email" control={fields} constraintText="Owner-visible only. Leave empty to keep the current value.">
                <CInput control={fields} name="email" type="email" />
              </CFormField>
              <CFormField label="Mode" name="mode" control={fields}>
                <CSelect control={fields} name="mode" options={MODE_OPTIONS} />
              </CFormField>
              <CFormField label="Daily book limit" name="dailyBookLimit" control={fields} constraintText="0–1000. Overrides the group allowance for this device.">
                <CInput control={fields} name="dailyBookLimit" type="number" />
              </CFormField>
              <CFormField label="Daily secondary limit" name="dailySecondaryLimit" control={fields} constraintText="0–5000">
                <CInput control={fields} name="dailySecondaryLimit" type="number" />
              </CFormField>
            </ColumnLayout>
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField label="Developer mode" name="developerModeEnabled" control={fields}>
                <CToggle control={fields} name="developerModeEnabled">
                  Enabled
                </CToggle>
              </CFormField>
              <CFormField label="Access" name="revoked" control={fields}>
                <CToggle control={fields} name="revoked">
                  Revoked
                </CToggle>
              </CFormField>
            </ColumnLayout>
            <FormError show={formState.isSubmitted && Object.keys(formState.errors).length > 0} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  );
}

function SkillModal({ skillId }: { skillId: string | null }) {
  const { data, closeModal, mutate } = useAdmin();
  const existing = data.config?.builtinSkills.find((skill) => skill.id === skillId);
  const defaults = useMemo<BuiltinSkillInput>(
    () => ({
      id: existing?.id ?? '',
      name: existing?.name ?? '',
      description: existing?.description ?? '',
      enabled: existing?.enabled ?? true,
      appliesTo: existing?.appliesTo ?? ['story'],
      languages: existing?.languages ?? ['ar', 'en'],
      body: existing?.body ?? '',
    }),
    [existing],
  );

  const { control, handleSubmit, formState } = useForm<BuiltinSkillInput, unknown, BuiltinSkillValues>({
    resolver: zodResolver(builtinSkillSchema),
    defaultValues: defaults,
    mode: 'onBlur',
  });

  const fields = toFieldControl(control);
  const languages = useWatch({ control, name: 'languages' });
  const arabicOnly = languages?.length === 1 && languages[0] === 'ar';

  const onSubmit = handleSubmit(async (values) => {
    const skill: BuiltinSkillConfig = { ...values };
    const current = data.config?.builtinSkills ?? [];
    const next = skillId
      ? current.map((entry) => (entry.id === skillId ? skill : entry))
      : [...current, skill];
    const saved = await mutate(
      () => adminApi.saveConfig({ builtinSkills: next }),
      skillId ? 'Built-in skill updated' : 'Built-in skill created',
    );
    if (saved) closeModal();
  });

  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="large"
      header={<Header variant="h1">{skillId ? 'Edit built-in skill' : 'Create built-in skill'}</Header>}
      footer={
        <ModalFooter formId="skill-form" submitLabel="Save skill" loading={formState.isSubmitting} />
      }
    >
      <form id="skill-form" onSubmit={onSubmit} noValidate>
        <Form errorIconAriaLabel="Validation error">
          <SpaceBetween size="l">
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField label="Skill id" name="id" control={fields} constraintText="Stable identifier used by the app, e.g. gentle-humour.">
                <CInput control={fields} name="id" disabled={Boolean(skillId)} />
              </CFormField>
              <CFormField label="Name" name="name" control={fields}>
                <CInput control={fields} name="name" />
              </CFormField>
            </ColumnLayout>
            <CFormField label="Description" name="description" control={fields} constraintText="Up to 300 characters, shown in the admin list.">
              <CTextarea control={fields} name="description" rows={2} />
            </CFormField>
            <ColumnLayout columns={3} variant="text-grid">
              <CFormField label="Applies to" name="appliesTo" control={fields}>
                <CMultiselect control={fields} name="appliesTo" options={SCOPE_OPTIONS} placeholder="Select stages" />
              </CFormField>
              <CFormField label="Languages" name="languages" control={fields}>
                <CMultiselect control={fields} name="languages" options={LANGUAGE_OPTIONS} placeholder="Select languages" />
              </CFormField>
              <CFormField label="State" name="enabled" control={fields}>
                <CToggle control={fields} name="enabled">
                  Enabled
                </CToggle>
              </CFormField>
            </ColumnLayout>
            <CFormField
              label="Skill instructions"
              name="body"
              control={fields}
              constraintText="Prompt text injected into the selected stages. Up to 4000 characters."
            >
              {arabicOnly ? (
                <Box nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
                  <CTextarea control={fields} name="body" rows={10} />
                </Box>
              ) : (
                <CTextarea control={fields} name="body" rows={10} />
              )}
            </CFormField>
            <FormError show={formState.isSubmitted && Object.keys(formState.errors).length > 0} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  );
}

function ReferenceModal({ referenceId }: { referenceId: string | null }) {
  const { data, closeModal, mutate } = useAdmin();
  const existing = data.config?.verifiedReferences.find((entry) => entry.id === referenceId);
  const defaults = useMemo<VerifiedReferenceInput>(
    () => ({
      id: existing?.id ?? '',
      category: existing?.category ?? 'dua',
      titleAr: existing?.titleAr ?? '',
      titleEn: existing?.titleEn ?? '',
      arabic: existing?.arabic ?? '',
      english: existing?.english ?? '',
      source: existing?.source ?? '',
      tags: (existing?.tags ?? []).join(', '),
      ageBands: existing?.ageBands ?? ['early'],
      enabled: existing?.enabled ?? true,
    }),
    [existing],
  );

  const { control, handleSubmit, formState } = useForm<
    VerifiedReferenceInput,
    unknown,
    VerifiedReferenceValues
  >({ resolver: zodResolver(verifiedReferenceSchema), defaultValues: defaults, mode: 'onBlur' });

  const fields = toFieldControl(control);

  const onSubmit = handleSubmit(async (values) => {
    const reference: VerifiedReferenceEntry = { ...values };
    const current = data.config?.verifiedReferences ?? [];
    const next = referenceId
      ? current.map((entry) => (entry.id === referenceId ? reference : entry))
      : [...current, reference];
    const saved = await mutate(
      () => adminApi.saveConfig({ verifiedReferences: next }),
      referenceId ? 'Verified reference updated' : 'Verified reference added',
    );
    if (saved) closeModal();
  });

  return (
    <Modal
      visible
      onDismiss={closeModal}
      size="large"
      header={
        <Header variant="h1" description="Arabic text is stored verbatim with tashkeel and never rewritten by a model.">
          {referenceId ? 'Edit verified reference' : 'Add verified reference'}
        </Header>
      }
      footer={
        <ModalFooter
          formId="reference-form"
          submitLabel="Save reference"
          loading={formState.isSubmitting}
        />
      }
    >
      <form id="reference-form" onSubmit={onSubmit} noValidate>
        <Form errorIconAriaLabel="Validation error">
          <SpaceBetween size="l">
            <ColumnLayout columns={3} variant="text-grid">
              <CFormField label="Reference id" name="id" control={fields}>
                <CInput control={fields} name="id" disabled={Boolean(referenceId)} />
              </CFormField>
              <CFormField label="Category" name="category" control={fields}>
                <CSelect control={fields} name="category" options={CATEGORY_OPTIONS} />
              </CFormField>
              <CFormField label="State" name="enabled" control={fields}>
                <CToggle control={fields} name="enabled">
                  Enabled
                </CToggle>
              </CFormField>
            </ColumnLayout>
            <ColumnLayout columns={2} variant="text-grid">
              <Box nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
                <CFormField label="العنوان بالعربية" name="titleAr" control={fields}>
                  <CInput control={fields} name="titleAr" />
                </CFormField>
              </Box>
              <CFormField label="English title" name="titleEn" control={fields}>
                <CInput control={fields} name="titleEn" />
              </CFormField>
            </ColumnLayout>
            <Box nativeAttributes={{ dir: 'rtl', lang: 'ar' }}>
              <CFormField label="النص العربي" name="arabic" control={fields} constraintText="Verbatim text with tashkeel, up to 2000 characters.">
                <CTextarea control={fields} name="arabic" rows={5} />
              </CFormField>
            </Box>
            <CFormField label="English translation" name="english" control={fields}>
              <CTextarea control={fields} name="english" rows={4} />
            </CFormField>
            <ColumnLayout columns={2} variant="text-grid">
              <CFormField label="Source" name="source" control={fields} constraintText="e.g. رواه البخاري / حصن المسلم">
                <CInput control={fields} name="source" />
              </CFormField>
              <CFormField label="Tags" name="tags" control={fields} constraintText="Comma separated, up to eight tags of 24 characters.">
                <CInput control={fields} name="tags" placeholder="sleep, gratitude" />
              </CFormField>
            </ColumnLayout>
            <CFormField label="Age bands" name="ageBands" control={fields}>
              <CMultiselect control={fields} name="ageBands" options={AGE_OPTIONS} placeholder="Select age bands" />
            </CFormField>
            <FormError show={formState.isSubmitted && Object.keys(formState.errors).length > 0} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  );
}