import { describe, expect, it } from 'vitest';
import { defaultServerConfig } from '../src/server/core/defaults';
import {
  MAX_PAGES_LIMIT,
  MAX_ROUTE_FALLBACKS,
  MAX_THINKING_BUDGET,
  activationGroupSchema,
  aiRoutingFormSchema,
  builtinSkillSchema,
  installationSchema,
  issueCodeSchema,
  signInSchema,
  verifiedReferenceSchema,
  type AiRoutingFormInput,
  type ActivationGroupInput,
  type BuiltinSkillInput,
  type InstallationInput,
  type IssueCodeInput,
  type VerifiedReferenceInput,
} from '../src/schemas/adminForms';

function issuePaths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  if (result.success) return [];
  return (result.error?.issues ?? []).map((issue) => issue.path.join('.'));
}

function routingInput(overrides: Partial<AiRoutingFormInput['routing']> = {}): AiRoutingFormInput {
  const routing = defaultServerConfig().routing;
  return {
    routing: {
      ...routing,
      bedrockRegion: routing.bedrockRegion ?? 'eu-central-1',
      bflBaseUrl: routing.bflBaseUrl ?? 'https://api.bfl.ai',
      recraftBaseUrl: routing.recraftBaseUrl ?? 'https://external.api.recraft.ai',
      inworldBaseUrl: routing.inworldBaseUrl ?? 'https://api.inworld.ai',
      pageSpotImageProvider: routing.pageSpotImageProvider ?? routing.pageImageProvider,
      pageSpotImageModel: routing.pageSpotImageModel ?? routing.pageImageModel,
      geminiThinkingBudget: String(routing.geminiThinkingBudget ?? 0),
      fallbacks: {
        outline: [],
        story: [],
        cover: [],
        pageImage: [],
        pageSpotImage: [],
        tts: [],
        stt: [],
        skillCompile: [],
      },
      ...overrides,
    },
    capabilities: { ...defaultServerConfig().capabilities },
    maxPages: '12',
  };
}

const capabilities = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

describe('signInSchema', () => {
  it('accepts a trimmed owner email and password', () => {
    const result = signInSchema.safeParse({ email: '  owner@bushi.books ', password: 'correct horse' });
    expect(result.success).toBe(true);
    expect(result.data?.email).toBe('owner@bushi.books');
  });

  it('requires both fields', () => {
    expect(issuePaths(signInSchema.safeParse({ email: '', password: '' }))).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
    expect(signInSchema.safeParse({ email: 'owner@bushi.books' }).success).toBe(false);
  });

  it('rejects malformed and oversized emails', () => {
    expect(signInSchema.safeParse({ email: 'not-an-email', password: 'x' }).success).toBe(false);
    expect(
      signInSchema.safeParse({ email: `${'a'.repeat(250)}@bushi.books`, password: 'x' }).success,
    ).toBe(false);
  });

  it('rejects an empty or oversized password', () => {
    expect(signInSchema.safeParse({ email: 'owner@bushi.books', password: '' }).success).toBe(false);
    expect(
      signInSchema.safeParse({ email: 'owner@bushi.books', password: 'x'.repeat(257) }).success,
    ).toBe(false);
    expect(
      signInSchema.safeParse({ email: 'owner@bushi.books', password: 'x'.repeat(256) }).success,
    ).toBe(true);
  });
});

describe('issueCodeSchema', () => {
  const valid: IssueCodeInput = {
    label: 'Al Noor family',
    mode: 'family',
    dailyBookLimit: '3',
    dailySecondaryLimit: '30',
  };

  it('coerces Cloudscape string inputs into numbers', () => {
    const result = issueCodeSchema.safeParse({ ...valid, label: '  Al Noor family  ' });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      label: 'Al Noor family',
      mode: 'family',
      dailyBookLimit: 3,
      dailySecondaryLimit: 30,
    });
  });

  it('requires a label and a known mode', () => {
    expect(issuePaths(issueCodeSchema.safeParse({ ...valid, label: '   ' }))).toContain('label');
    expect(issuePaths(issueCodeSchema.safeParse({ ...valid, mode: 'school' }))).toContain('mode');
    expect(issueCodeSchema.safeParse({ ...valid, mode: 'teacher' }).success).toBe(true);
  });

  it('enforces the label length boundary', () => {
    expect(issueCodeSchema.safeParse({ ...valid, label: 'a'.repeat(80) }).success).toBe(true);
    expect(issueCodeSchema.safeParse({ ...valid, label: 'a'.repeat(81) }).success).toBe(false);
  });

  it('enforces daily limit boundaries and whole numbers', () => {
    expect(issueCodeSchema.safeParse({ ...valid, dailyBookLimit: '0' }).success).toBe(true);
    expect(issueCodeSchema.safeParse({ ...valid, dailyBookLimit: '1000' }).success).toBe(true);
    for (const value of ['1001', '-1', '2.5', 'abc', '', '  ']) {
      expect(issueCodeSchema.safeParse({ ...valid, dailyBookLimit: value }).success).toBe(false);
    }
    expect(issueCodeSchema.safeParse({ ...valid, dailySecondaryLimit: '5000' }).success).toBe(true);
    expect(issueCodeSchema.safeParse({ ...valid, dailySecondaryLimit: '5001' }).success).toBe(false);
  });
});

describe('activationGroupSchema', () => {
  const valid: ActivationGroupInput = {
    label: 'Pilot classroom',
    dailyBookLimit: '5',
    dailySecondaryLimit: '50',
    redemptionsPaused: false,
    developerModeEnabled: false,
    revoked: false,
    overrideCapabilities: true,
    capabilities: { ...capabilities },
  };

  it('accepts a full group payload with capability overrides', () => {
    const result = activationGroupSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.data?.dailyBookLimit).toBe(5);
    expect(result.data?.capabilities.canGenerateStories).toBe(true);
  });

  it('requires every capability flag to be a boolean', () => {
    const result = activationGroupSchema.safeParse({
      ...valid,
      capabilities: { ...capabilities, canUseReadAloud: 'yes' },
    });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain('capabilities.canUseReadAloud');
    expect(
      activationGroupSchema.safeParse({ ...valid, capabilities: { canGenerateStories: true } }).success,
    ).toBe(false);
  });

  it('rejects string booleans and out-of-range limits', () => {
    expect(
      activationGroupSchema.safeParse({ ...valid, redemptionsPaused: 'true' }).success,
    ).toBe(false);
    expect(activationGroupSchema.safeParse({ ...valid, dailyBookLimit: '1001' }).success).toBe(false);
    expect(
      activationGroupSchema.safeParse({ ...valid, dailySecondaryLimit: '-5' }).success,
    ).toBe(false);
    expect(activationGroupSchema.safeParse({ ...valid, label: '' }).success).toBe(false);
  });
});

describe('installationSchema', () => {
  const valid: InstallationInput = {
    label: 'Kitchen tablet',
    displayName: 'Amina',
    email: 'parent@example.com',
    mode: 'family',
    dailyBookLimit: '3',
    dailySecondaryLimit: '30',
    revoked: false,
    developerModeEnabled: true,
  };

  it('accepts a complete installation payload', () => {
    const result = installationSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.data?.dailySecondaryLimit).toBe(30);
    expect(result.data?.developerModeEnabled).toBe(true);
  });

  it('allows an empty display name and email but validates a provided email', () => {
    expect(
      installationSchema.safeParse({ ...valid, displayName: '', email: '' }).success,
    ).toBe(true);
    expect(issuePaths(installationSchema.safeParse({ ...valid, email: 'nope' }))).toContain('email');
    expect(
      installationSchema.safeParse({ ...valid, email: ' parent@example.com ' }).data?.email,
    ).toBe('parent@example.com');
  });

  it('enforces field boundaries', () => {
    expect(installationSchema.safeParse({ ...valid, label: 'a'.repeat(81) }).success).toBe(false);
    expect(installationSchema.safeParse({ ...valid, displayName: 'a'.repeat(61) }).success).toBe(false);
    expect(installationSchema.safeParse({ ...valid, mode: 'classroom' }).success).toBe(false);
    expect(installationSchema.safeParse({ ...valid, dailyBookLimit: '1.5' }).success).toBe(false);
    expect(installationSchema.safeParse({ ...valid, label: '' }).success).toBe(false);
  });
});

describe('aiRoutingFormSchema', () => {
  it('accepts the shipped default routing and coerces numeric fields', () => {
    const result = aiRoutingFormSchema.safeParse(routingInput());
    expect(result.success).toBe(true);
    expect(result.data?.maxPages).toBe(12);
    expect(result.data?.routing.geminiThinkingBudget).toBe(0);
  });

  it('enforces the max pages boundary', () => {
    expect(aiRoutingFormSchema.safeParse(routingInput()).success).toBe(true);
    expect(
      aiRoutingFormSchema.safeParse({ ...routingInput(), maxPages: String(MAX_PAGES_LIMIT) }).success,
    ).toBe(true);
    for (const value of ['0', String(MAX_PAGES_LIMIT + 1), '3.5', '']) {
      const result = aiRoutingFormSchema.safeParse({ ...routingInput(), maxPages: value });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toContain('maxPages');
    }
  });

  it('enforces the Gemini thinking budget range', () => {
    for (const value of ['-1', '0', String(MAX_THINKING_BUDGET)]) {
      expect(
        aiRoutingFormSchema.safeParse(routingInput({ geminiThinkingBudget: value })).success,
      ).toBe(true);
    }
    for (const value of ['-2', String(MAX_THINKING_BUDGET + 1), 'abc']) {
      expect(
        aiRoutingFormSchema.safeParse(routingInput({ geminiThinkingBudget: value })).success,
      ).toBe(false);
    }
  });

  it('requires https provider endpoints', () => {
    expect(
      issuePaths(aiRoutingFormSchema.safeParse(routingInput({ alibabaBaseUrl: 'http://example.com/v1' }))),
    ).toContain('routing.alibabaBaseUrl');
    expect(
      aiRoutingFormSchema.safeParse(routingInput({ geminiBaseUrl: 'not a url' })).success,
    ).toBe(false);
    expect(
      aiRoutingFormSchema.safeParse(routingInput({ geminiBaseUrl: 'https://example.com/v1beta' })).success,
    ).toBe(true);
  });

  it('requires a non-empty allowlist within the size limit', () => {
    expect(issuePaths(aiRoutingFormSchema.safeParse(routingInput({ allowedModels: [] })))).toContain(
      'routing.allowedModels',
    );
    expect(
      aiRoutingFormSchema.safeParse(
        routingInput({ allowedModels: Array.from({ length: 61 }, (_, index) => `model-${index}`) }),
      ).success,
    ).toBe(false);
  });

  it('rejects a primary model that is not allowlisted', () => {
    const result = aiRoutingFormSchema.safeParse(
      routingInput({ storyProvider: 'alibaba', storyModel: 'qwen4-max' }),
    );
    expect(result.success).toBe(true);
    const missing = aiRoutingFormSchema.safeParse(
      routingInput({ storyModel: 'gemini-9-ultra', allowedModels: ['gemini-3.8-flash'] }),
    );
    expect(missing.success).toBe(false);
    expect(issuePaths(missing)).toContain('routing.storyModel');
  });

  it('rejects a model that cannot serve the slot capability', () => {
    const result = aiRoutingFormSchema.safeParse(
      routingInput({ storyProvider: 'alibaba', storyModel: 'wan2.7-image' }),
    );
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain('routing.storyModel');
    expect(
      aiRoutingFormSchema.safeParse(
        routingInput({ coverProvider: 'alibaba', coverModel: 'wan2.7-image' }),
      ).success,
    ).toBe(true);
  });

  it('validates ordered fallbacks per slot', () => {
    const candidate = { provider: 'alibaba', model: 'qwen3.8-flash' } as const;
    expect(
      aiRoutingFormSchema.safeParse(
        routingInput({ fallbacks: { ...routingInput().routing.fallbacks, story: [candidate] } }),
      ).success,
    ).toBe(true);

    const tooMany = aiRoutingFormSchema.safeParse(
      routingInput({
        fallbacks: {
          ...routingInput().routing.fallbacks,
          story: Array.from({ length: MAX_ROUTE_FALLBACKS + 1 }, () => candidate),
        },
      }),
    );
    expect(tooMany.success).toBe(false);
    expect(issuePaths(tooMany)).toContain('routing.fallbacks.story');

    const notAllowed = aiRoutingFormSchema.safeParse(
      routingInput({
        fallbacks: {
          ...routingInput().routing.fallbacks,
          story: [{ provider: 'gemini', model: 'gemini-9-ultra' }],
        },
      }),
    );
    expect(notAllowed.success).toBe(false);
    expect(issuePaths(notAllowed)).toContain('routing.fallbacks.story.0.model');

    const wrongCapability = aiRoutingFormSchema.safeParse(
      routingInput({
        fallbacks: {
          ...routingInput().routing.fallbacks,
          tts: [{ provider: 'alibaba', model: 'qwen3.8-flash' }],
        },
      }),
    );
    expect(wrongCapability.success).toBe(false);
    expect(issuePaths(wrongCapability)).toContain('routing.fallbacks.tts.0.model');
  });

  it('requires every capability flag and a known provider', () => {
    const input = routingInput();
    const result = aiRoutingFormSchema.safeParse({
      ...input,
      capabilities: { ...input.capabilities, canGenerateImages: undefined },
      routing: { ...input.routing, outlineProvider: 'openai' },
    });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain('capabilities.canGenerateImages');
    expect(issuePaths(result)).toContain('routing.outlineProvider');
  });
});

describe('builtinSkillSchema', () => {
  const valid: BuiltinSkillInput = {
    id: 'gentle-humour',
    name: 'Gentle Humour',
    description: 'Light, warm humour that never mocks.',
    enabled: true,
    appliesTo: ['story'],
    languages: ['ar', 'en'],
    body: 'Keep jokes kind and age-appropriate.',
  };

  it('accepts a complete skill', () => {
    const result = builtinSkillSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.data?.appliesTo).toEqual(['story']);
  });

  it('requires id, name, description and instructions', () => {
    for (const field of ['id', 'name', 'description', 'body'] as const) {
      const result = builtinSkillSchema.safeParse({ ...valid, [field]: '  ' });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toContain(field);
    }
  });

  it('enforces stage and language selection limits', () => {
    expect(issuePaths(builtinSkillSchema.safeParse({ ...valid, appliesTo: [] }))).toContain('appliesTo');
    expect(
      builtinSkillSchema.safeParse({ ...valid, appliesTo: ['outline', 'story', 'cover'] }).success,
    ).toBe(true);
    expect(
      builtinSkillSchema.safeParse({ ...valid, appliesTo: ['outline', 'story', 'cover', 'tts'] }).success,
    ).toBe(false);
    expect(issuePaths(builtinSkillSchema.safeParse({ ...valid, languages: [] }))).toContain('languages');
    expect(builtinSkillSchema.safeParse({ ...valid, languages: ['fr'] }).success).toBe(false);
  });

  it('enforces text length boundaries', () => {
    expect(builtinSkillSchema.safeParse({ ...valid, description: 'a'.repeat(300) }).success).toBe(true);
    expect(builtinSkillSchema.safeParse({ ...valid, description: 'a'.repeat(301) }).success).toBe(false);
    expect(builtinSkillSchema.safeParse({ ...valid, body: 'a'.repeat(4000) }).success).toBe(true);
    expect(builtinSkillSchema.safeParse({ ...valid, body: 'a'.repeat(4001) }).success).toBe(false);
    expect(builtinSkillSchema.safeParse({ ...valid, enabled: 'true' }).success).toBe(false);
  });
});

describe('verifiedReferenceSchema', () => {
  const valid: VerifiedReferenceInput = {
    id: 'dua-sleep',
    category: 'dua',
    titleAr: 'دعاء النوم',
    titleEn: 'Dua before sleeping',
    arabic: 'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا',
    english: 'In Your name, O Allah, I die and I live.',
    source: 'رواه البخاري',
    tags: 'sleep, night',
    ageBands: ['early', 'middle'],
    enabled: true,
  };

  it('accepts a complete reference and splits tags', () => {
    const result = verifiedReferenceSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.data?.tags).toEqual(['sleep', 'night']);
    expect(result.data?.arabic).toBe(valid.arabic);
  });

  it('accepts an empty tag list', () => {
    const result = verifiedReferenceSchema.safeParse({ ...valid, tags: '  ' });
    expect(result.success).toBe(true);
    expect(result.data?.tags).toEqual([]);
  });

  it('enforces tag count and length limits', () => {
    expect(
      verifiedReferenceSchema.safeParse({ ...valid, tags: Array.from({ length: 8 }, (_, i) => `t${i}`).join(',') }).success,
    ).toBe(true);
    expect(
      issuePaths(
        verifiedReferenceSchema.safeParse({
          ...valid,
          tags: Array.from({ length: 9 }, (_, i) => `t${i}`).join(','),
        }),
      ),
    ).toContain('tags');
    expect(
      verifiedReferenceSchema.safeParse({ ...valid, tags: 'a'.repeat(25) }).success,
    ).toBe(false);
    expect(
      verifiedReferenceSchema.safeParse({ ...valid, tags: 'a'.repeat(201) }).success,
    ).toBe(false);
  });

  it('requires verbatim text, translation, source and titles', () => {
    for (const field of ['id', 'titleAr', 'titleEn', 'arabic', 'english', 'source'] as const) {
      const result = verifiedReferenceSchema.safeParse({ ...valid, [field]: '' });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toContain(field);
    }
  });

  it('enforces category, age bands and length boundaries', () => {
    expect(verifiedReferenceSchema.safeParse({ ...valid, category: 'story' }).success).toBe(false);
    expect(verifiedReferenceSchema.safeParse({ ...valid, category: 'hadith' }).success).toBe(true);
    expect(issuePaths(verifiedReferenceSchema.safeParse({ ...valid, ageBands: [] }))).toContain('ageBands');
    expect(verifiedReferenceSchema.safeParse({ ...valid, ageBands: ['teens'] }).success).toBe(false);
    expect(verifiedReferenceSchema.safeParse({ ...valid, arabic: 'ا'.repeat(2000) }).success).toBe(true);
    expect(verifiedReferenceSchema.safeParse({ ...valid, arabic: 'ا'.repeat(2001) }).success).toBe(false);
    expect(verifiedReferenceSchema.safeParse({ ...valid, titleEn: 'a'.repeat(121) }).success).toBe(false);
    expect(verifiedReferenceSchema.safeParse({ ...valid, enabled: 'yes' }).success).toBe(false);
  });
});