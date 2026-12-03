import type { AgeBand, AiCapabilities, AiProvider, ModelRoutingConfig, RouteCandidate, RouteSlot, SafetyPolicy, ServerConfig, VerifiedReferenceEntry } from './types';
import { isModelCompatibleForSlot } from './modelRegistry';

const VALID_PROVIDERS = new Set<AiProvider>(['alibaba', 'gemini', 'bedrock', 'bfl', 'recraft', 'inworld']);

export const DEFAULT_AI_CAPABILITIES: AiCapabilities = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

export const DEFAULT_SAFETY_POLICY: SafetyPolicy = { maxPages: 25 };

/**
 * Configs stored before the unified access model have no capabilities/policy block.
 * Those installations were already allowed every AI task, so fill the defaults rather
 * than silently revoking pilot users. Explicit `false` values are always preserved.
 */
export function normalizeServerConfig(input: ServerConfig): ServerConfig {
  const raw = input as ServerConfig & { capabilities?: Partial<AiCapabilities>; policy?: Partial<SafetyPolicy> };
  const capabilities = { ...DEFAULT_AI_CAPABILITIES };
  for (const key of Object.keys(capabilities) as (keyof AiCapabilities)[]) {
    if (typeof raw.capabilities?.[key] === 'boolean') capabilities[key] = raw.capabilities[key] as boolean;
  }
  const maxPages = Number(raw.policy?.maxPages);
  const defaults = defaultServerConfig();
  const rawRouting = raw.routing as Partial<ModelRoutingConfig> | undefined;
  const routing: ModelRoutingConfig = { ...defaults.routing, ...rawRouting };
  // Legacy configs created before pageSpotImage existed must inherit pageImage rather than
  // silently switching spot illustrations to the new default provider/model.
  if (typeof rawRouting?.pageSpotImageProvider !== 'string' || !rawRouting.pageSpotImageProvider.trim()) {
    routing.pageSpotImageProvider = routing.pageImageProvider;
  }
  if (typeof rawRouting?.pageSpotImageModel !== 'string' || !rawRouting.pageSpotImageModel.trim()) {
    routing.pageSpotImageModel = routing.pageImageModel;
  }
  routing.bedrockRegion =
    typeof rawRouting?.bedrockRegion === 'string' && rawRouting.bedrockRegion.trim()
      ? rawRouting.bedrockRegion.trim()
      : defaults.routing.bedrockRegion;
  routing.bflBaseUrl =
    typeof rawRouting?.bflBaseUrl === 'string' && rawRouting.bflBaseUrl.trim()
      ? rawRouting.bflBaseUrl.trim()
      : defaults.routing.bflBaseUrl;
  routing.recraftBaseUrl =
    typeof rawRouting?.recraftBaseUrl === 'string' && rawRouting.recraftBaseUrl.trim()
      ? rawRouting.recraftBaseUrl.trim()
      : defaults.routing.recraftBaseUrl;
  routing.inworldBaseUrl =
    typeof rawRouting?.inworldBaseUrl === 'string' && rawRouting.inworldBaseUrl.trim()
      ? rawRouting.inworldBaseUrl.trim()
      : defaults.routing.inworldBaseUrl;
  // Older unified configs stored Alibaba text/audio models without provider fields.
  // Keep explicitly selected Alibaba routes, but move legacy Gemini routes to the
  // current Gemini defaults so the saved configuration remains provider-compatible.
  const legacyAlibabaTextModels = new Set([
    'qwen4-max',
    'qwen3.8-max',
    'qwen3.8-flash',
    'qwen3.7-plus',
    'qwen3.7-max',
    'qwen3.6-flash',
    'qwen-audio-3.0-tts-plus',
    'qwen-audio-3.0-asr-flash',
  ]);
  const legacyRoutes = [
    ['outlineProvider', 'outlineModel'],
    ['storyProvider', 'storyModel'],
    ['ttsProvider', 'ttsModel'],
    ['sttProvider', 'sttModel'],
    ['skillCompileProvider', 'skillCompileModel'],
  ] as const;
  for (const [providerKey, modelKey] of legacyRoutes) {
    if (routing[providerKey] === 'gemini' && legacyAlibabaTextModels.has(routing[modelKey])) {
      routing[modelKey] = defaults.routing[modelKey];
    }
  }
  routing.allowedModels = [...new Set([...(routing.allowedModels ?? []), ...defaults.routing.allowedModels])];
  routing.geminiThinkingBudget =
    typeof routing.geminiThinkingBudget === 'number' &&
    Number.isInteger(routing.geminiThinkingBudget) &&
    routing.geminiThinkingBudget >= -1 &&
    routing.geminiThinkingBudget <= 24576
      ? routing.geminiThinkingBudget
      : defaults.routing.geminiThinkingBudget;
  routing.geminiThinkingLevel =
    rawRouting?.geminiThinkingLevel === 'LOW' || rawRouting?.geminiThinkingLevel === 'MEDIUM' || rawRouting?.geminiThinkingLevel === 'HIGH'
      ? rawRouting.geminiThinkingLevel
      : defaults.routing.geminiThinkingLevel;
  // Repair persisted primary routes that are no longer compatible with their task.
  const primaryRoutes = [
    ['outline', 'outlineProvider', 'outlineModel'],
    ['story', 'storyProvider', 'storyModel'],
    ['cover', 'coverProvider', 'coverModel'],
    ['pageImage', 'pageImageProvider', 'pageImageModel'],
    ['pageSpotImage', 'pageSpotImageProvider', 'pageSpotImageModel'],
    ['tts', 'ttsProvider', 'ttsModel'],
    ['stt', 'sttProvider', 'sttModel'],
    ['skillCompile', 'skillCompileProvider', 'skillCompileModel'],
  ] as const;
  for (const [slot, providerKey, modelKey] of primaryRoutes) {
    if (!routing.allowedModels.includes(routing[modelKey]) ||
        !isModelCompatibleForSlot(routing[providerKey], routing[modelKey], slot)) {
      routing[providerKey] = defaults.routing[providerKey];
      routing[modelKey] = defaults.routing[modelKey];
    }
  }
  // Prune fallback routes to valid, allowlisted, provider-compatible models so a stale
  // backup entry can never fail an otherwise-good task at runtime.
  if (routing.fallbacks) {
    const slots: RouteSlot[] = ['outline', 'story', 'cover', 'pageImage', 'pageSpotImage', 'tts', 'stt', 'skillCompile'];
    const cleaned: Partial<Record<RouteSlot, RouteCandidate[]>> = {};
    for (const slot of slots) {
      const list = routing.fallbacks[slot];
      if (!Array.isArray(list)) continue;
      const seen = new Set<string>();
      const kept: RouteCandidate[] = [];
      for (const candidate of list) {
        if (!candidate || !VALID_PROVIDERS.has(candidate.provider)) continue;
        if (typeof candidate.model !== 'string' || !candidate.model) continue;
        if (!routing.allowedModels.includes(candidate.model)) continue;
        if (!isModelCompatibleForSlot(candidate.provider, candidate.model, slot)) continue;
        const key = `${candidate.provider}:${candidate.model}`;
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push({ provider: candidate.provider, model: candidate.model });
      }
      if (kept.length > 0) cleaned[slot] = kept.slice(0, 3);
    }
    routing.fallbacks = cleaned;
  }
  return {
    ...raw,
    routing,
    capabilities,
    policy: {
      maxPages: Number.isFinite(maxPages) && maxPages > 0 ? Math.min(25, Math.floor(maxPages)) : DEFAULT_SAFETY_POLICY.maxPages,
    },
  };
}

export const DEFAULT_VERIFIED_REFERENCES: VerifiedReferenceEntry[] = [
  {
    id: 'dua-food-before',
    category: 'dua',
    titleAr: 'دعاء قبل الطعام',
    titleEn: 'Before Eating',
    arabic: 'بِسْمِ اللَّهِ',
    english: 'In the name of Allah.',
    source: 'رواه البخاري ومسلم — حصن المسلم',
    tags: ['food', 'eating', 'meal', 'dinner', 'lunch', 'breakfast', 'طعام', 'أكل', 'غداء', 'عشاء', 'فطور'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-food-after',
    category: 'dua',
    titleAr: 'دعاء بعد الطعام',
    titleEn: 'After Eating',
    arabic: 'الْحَمْدُ لِلَّهِ الَّذِي أَطْعَمَنِي هَذَا وَرَزَقَنِيهِ مِنْ غَيْرِ حَوْلٍ مِنِّي وَلَا قُوَّةٍ',
    english: 'All praise is for Allah who fed me this and provided it for me without any might or power from myself.',
    source: 'رواه الترمذي وأبو داود (حسن) — حصن المسلم',
    tags: ['food', 'eating', 'gratitude', 'meal', 'طعام', 'أكل', 'شكر', 'الحمد'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-riding-vehicle',
    category: 'dua',
    titleAr: 'دعاء ركوب السيارة (الدابة)',
    titleEn: 'Riding a Car / Vehicle',
    arabic: 'بِسْمِ اللَّهِ، الْحَمْدُ لِلَّهِ، سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ، وَإِنَّا إِلَى رَبِّنَا لَمُنْقَلِبُونَ',
    english: 'In the name of Allah, all praise is for Allah. Glory be to Him who has subjected this to us, and we could never have done it by ourselves. And surely to our Lord we shall return.',
    source: 'سورة الزخرف 13-14، رواه أبو داود والترمذي (صحيح) — حصن المسلم',
    tags: ['car', 'bus', 'ride', 'riding', 'trip', 'school bus', 'سيارة', 'ركوب', 'حافلة', 'باص', 'مشوار'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-travel',
    category: 'dua',
    titleAr: 'دعاء السفر',
    titleEn: 'Travel Dua',
    arabic: 'اللَّهُمَّ إِنَّا نَسْأَلُكَ فِي سَفَرِنَا هَذَا الْبِرَّ وَالتَّقْوَى، وَمِنَ الْعَمَلِ مَا تَرْضَى، اللَّهُمَّ هَوِّنْ عَلَيْنَا سَفَرَنَا هَذَا وَاطْوِ عَنَّا بُعْدَهُ',
    english: 'O Allah, we ask You on this journey of ours for righteousness, piety, and deeds that please You. O Allah, make this journey easy for us and shorten its distance.',
    source: 'رواه مسلم — حصن المسلم',
    tags: ['travel', 'journey', 'adventure', 'airplane', 'vacation', 'سفر', 'رحلة', 'طائرة', 'مغامرة'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-sleep',
    category: 'dua',
    titleAr: 'دعاء النوم',
    titleEn: 'Before Sleeping',
    arabic: 'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا',
    english: 'In Your name, O Allah, I sleep (die) and I wake (live).',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['bedtime', 'sleep', 'night', 'dream', 'نوم', 'ليل', 'سرير', 'حلم'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-leaving-home',
    category: 'dua',
    titleAr: 'دعاء الخروج من المنزل',
    titleEn: 'Leaving Home',
    arabic: 'بِسْمِ اللَّهِ، تَوَكَّلْتُ عَلَى اللَّهِ، وَلَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ',
    english: 'In the name of Allah, I place my trust in Allah, and there is no might nor power except with Allah.',
    source: 'رواه أبو داود والترمذي (صحيح) — حصن المسلم',
    tags: ['home', 'school', 'morning', 'outside', 'منزل', 'بيت', 'مدرسة', 'صباح', 'خروج'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-waking-up',
    category: 'dua',
    titleAr: 'دعاء الاستيقاظ من النوم',
    titleEn: 'Waking Up',
    arabic: 'الْحَمْدُ لِلَّهِ الَّذِي أَحْيَانَا بَعْدَ مَا أَمَاتَنَا وَإِلَيْهِ النُّشُورُ',
    english: 'All praise is for Allah who gave us life after causing us to sleep (die), and to Him is the resurrection.',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['wake up', 'waking', 'morning', 'sunrise', 'alarm', 'استيقاظ', 'صباح', 'صحو', 'فجر'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-entering-home',
    category: 'dua',
    titleAr: 'دعاء دخول المنزل',
    titleEn: 'Entering Home',
    arabic: 'بِسْمِ اللَّهِ وَلَجْنَا، وَبِسْمِ اللَّهِ خَرَجْنَا، وَعَلَى اللَّهِ رَبِّنَا تَوَكَّلْنَا',
    english: 'In the name of Allah we enter, in the name of Allah we leave, and upon Allah our Lord we rely.',
    source: 'رواه أبو داود — حصن المسلم',
    tags: ['entering home', 'house', 'family', 'return', 'منزل', 'بيت', 'دخول', 'عائلة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-entering-bathroom',
    category: 'dua',
    titleAr: 'دعاء دخول الخلاء',
    titleEn: 'Entering the Bathroom',
    arabic: 'بِسْمِ اللَّهِ، اللَّهُمَّ إِنِّي أَعُوذُ بِكَ مِنَ الْخُبُثِ وَالْخَبَائِثِ',
    english: 'In the name of Allah. O Allah, I seek refuge in You from all evil and harmful things.',
    source: 'رواه البخاري ومسلم — حصن المسلم',
    tags: ['bathroom', 'washroom', 'toilet', 'cleanliness', 'حمام', 'خلاء', 'نظافة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-leaving-bathroom',
    category: 'dua',
    titleAr: 'دعاء الخروج من الخلاء',
    titleEn: 'Leaving the Bathroom',
    arabic: 'غُفْرَانَكَ',
    english: 'I ask You (Allah) for Your forgiveness.',
    source: 'رواه أبو داود والترمذي (صحيح) — حصن المسلم',
    tags: ['bathroom', 'washroom', 'toilet', 'forgiveness', 'حمام', 'خلاء', 'غفرانك'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-wearing-clothes',
    category: 'dua',
    titleAr: 'دعاء لبس الثوب',
    titleEn: 'Wearing Clothes',
    arabic: 'الْحَمْدُ لِلَّهِ الَّذِي كَسَانِي هَذَا الثَّوْبَ وَرَزَقَنِيهِ مِنْ غَيْرِ حَوْلٍ مِنِّي وَلَا قُوَّةٍ',
    english: 'All praise is for Allah who clothed me with this garment and provided it for me without any might or power from myself.',
    source: 'رواه أبو داود والترمذي (حسن) — حصن المسلم',
    tags: ['clothes', 'dress', 'outfit', 'eid', 'getting dressed', 'ملابس', 'ثوب', 'لباس', 'عيد'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-looking-mirror',
    category: 'dua',
    titleAr: 'دعاء النظر في المرآة',
    titleEn: 'Looking in the Mirror',
    arabic: 'اللَّهُمَّ أَنْتَ حَسَّنْتَ خَلْقِي فَحَسِّنْ خُلُقِي',
    english: 'O Allah, just as You made my appearance good, make my character good as well.',
    source: 'رواه أحمد (صحيح)',
    tags: ['mirror', 'character', 'manners', 'appearance', 'reflection', 'مرآة', 'خلق', 'أخلاق'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-rain',
    category: 'dua',
    titleAr: 'دعاء نزول المطر',
    titleEn: 'When It Rains',
    arabic: 'اللَّهُمَّ صَيِّبًا نَافِعًا',
    english: 'O Allah, make it a beneficial rain.',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['rain', 'weather', 'clouds', 'nature', 'water', 'storm', 'مطر', 'غيث', 'سحاب', 'طبيعة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-thunder',
    category: 'dua',
    titleAr: 'دعاء سماع الرعد',
    titleEn: 'When Hearing Thunder',
    arabic: 'سُبْحَانَ الَّذِي يُسَبِّحُ الرَّعْدُ بِحَمْدِهِ وَالْمَلَائِكَةُ مِنْ خِيفَتِهِ',
    english: 'Glory be to Him whom the thunder praises with His gratitude, and the angels out of awe of Him.',
    source: 'موطأ مالك (صحيح عن ابن الزبير) — حصن المسلم',
    tags: ['thunder', 'lightning', 'storm', 'scared', 'weather', 'رعد', 'برق', 'عاصفة', 'خوف'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-wind',
    category: 'dua',
    titleAr: 'دعاء هبوب الريح',
    titleEn: 'When the Wind Blows',
    arabic: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ خَيْرَهَا، وَأَعُوذُ بِكَ مِنْ شَرِّهَا',
    english: 'O Allah, I ask You for the good of this wind, and I seek refuge in You from its harm.',
    source: 'رواه أبو داود وابن ماجه (صحيح) — حصن المسلم',
    tags: ['wind', 'breeze', 'weather', 'storm', 'ريح', 'رياح', 'هواء', 'طقس'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-visiting-sick',
    category: 'dua',
    titleAr: 'دعاء زيارة المريض',
    titleEn: 'Visiting the Sick',
    arabic: 'لَا بَأْسَ، طَهُورٌ إِنْ شَاءَ اللَّهُ',
    english: 'No harm; it is a purification, if Allah wills.',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['sick', 'hospital', 'doctor', 'get well', 'healing', 'care', 'مريض', 'مستشفى', 'شفاء', 'عيادة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-sneezing',
    category: 'dua',
    titleAr: 'دعاء العطاس',
    titleEn: 'When Sneezing',
    arabic: 'الْحَمْدُ لِلَّهِ',
    english: 'All praise is for Allah.',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['sneeze', 'sneezing', 'manners', 'politeness', 'عطاس', 'عطس', 'أدب', 'الحمد'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-sneezing-reply',
    category: 'dua',
    titleAr: 'تشميت العاطس والرد عليه',
    titleEn: 'Replying to Someone Who Sneezes',
    arabic: 'يَرْحَمُكَ اللَّهُ — يَهْدِيكُمُ اللَّهُ وَيُصْلِحُ بَالَكُمْ',
    english: 'May Allah have mercy on you. — May Allah guide you and set your affairs right.',
    source: 'رواه البخاري — حصن المسلم',
    tags: ['sneeze', 'reply', 'manners', 'friendship', 'عطاس', 'تشميت', 'أدب', 'رحمة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-anger',
    category: 'dua',
    titleAr: 'دعاء عند الغضب',
    titleEn: 'When Feeling Angry',
    arabic: 'أَعُوذُ بِاللَّهِ مِنَ الشَّيْطَانِ الرَّجِيمِ',
    english: 'I seek refuge in Allah from the accursed Shaytan.',
    source: 'رواه البخاري ومسلم — حصن المسلم',
    tags: ['anger', 'angry', 'mad', 'frustrated', 'calm', 'patience', 'غضب', 'هدوء', 'صبر', 'شيطان'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-seeking-knowledge',
    category: 'dua',
    titleAr: 'دعاء طلب العلم',
    titleEn: 'Seeking Knowledge',
    arabic: 'رَبِّ زِدْنِي عِلْمًا',
    english: 'My Lord, increase me in knowledge.',
    source: 'سورة طه 114',
    tags: ['knowledge', 'learning', 'study', 'school', 'reading', 'homework', 'science', 'علم', 'تعلم', 'مدرسة', 'قراءة', 'دراسة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-useful-knowledge',
    category: 'dua',
    titleAr: 'دعاء العلم النافع والرزق الطيب',
    titleEn: 'Useful Knowledge & Good Provision',
    arabic: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْمًا نَافِعًا، وَرِزْقًا طَيِّبًا، وَعَمَلًا مُتَقَبَّلًا',
    english: 'O Allah, I ask You for beneficial knowledge, pure provision, and deeds that are accepted.',
    source: 'رواه ابن ماجه (صحيح) — حصن المسلم',
    tags: ['knowledge', 'school', 'learning', 'morning', 'study', 'علم', 'نافع', 'عمل', 'مدرسة'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-entering-masjid',
    category: 'dua',
    titleAr: 'دعاء دخول المسجد',
    titleEn: 'Entering the Masjid',
    arabic: 'اللَّهُمَّ افْتَحْ لِي أَبْوَابَ رَحْمَتِكَ',
    english: 'O Allah, open for me the doors of Your mercy.',
    source: 'رواه مسلم — حصن المسلم',
    tags: ['masjid', 'mosque', 'prayer', 'jummah', 'ramadan', 'مسجد', 'صلاة', 'جمعة', 'رحمة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-leaving-masjid',
    category: 'dua',
    titleAr: 'دعاء الخروج من المسجد',
    titleEn: 'Leaving the Masjid',
    arabic: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ مِنْ فَضْلِكَ',
    english: 'O Allah, I ask You from Your bounty.',
    source: 'رواه مسلم — حصن المسلم',
    tags: ['masjid', 'mosque', 'prayer', 'bounty', 'مسجد', 'صلاة', 'فضل'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-parents',
    category: 'dua',
    titleAr: 'الدعاء للوالدين',
    titleEn: 'Dua for Parents',
    arabic: 'رَّبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا',
    english: 'My Lord, have mercy upon them both as they raised me when I was small.',
    source: 'سورة الإسراء 24',
    tags: ['parents', 'mom', 'dad', 'mother', 'father', 'family', 'love', 'والدين', 'أمي', 'أبي', 'عائلة', 'رحمة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-morning-evening-protection',
    category: 'dua',
    titleAr: 'دعاء الحفظ في الصباح والمساء',
    titleEn: 'Morning & Evening Protection',
    arabic: 'بِسْمِ اللَّهِ الَّذِي لَا يَضُرُّ مَعَ اسْمِهِ شَيْءٌ فِي الْأَرْضِ وَلَا فِي السَّمَاءِ وَهُوَ السَّمِيعُ الْعَلِيمُ',
    english: 'In the name of Allah, with whose name nothing on earth or in heaven can cause harm, and He is the All-Hearing, the All-Knowing.',
    source: 'رواه أبو داود والترمذي (صحيح) — حصن المسلم',
    tags: ['protection', 'safety', 'morning', 'evening', 'fear', 'أذكار', 'حفظ', 'أمان', 'صباح', 'مساء'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-contentment',
    category: 'dua',
    titleAr: 'دعاء الرضا بالله ربًّا',
    titleEn: 'Being Pleased with Allah',
    arabic: 'رَضِيتُ بِاللَّهِ رَبًّا، وَبِالْإِسْلَامِ دِينًا، وَبِمُحَمَّدٍ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ نَبِيًّا',
    english: 'I am pleased with Allah as my Lord, with Islam as my religion, and with Muhammad (peace be upon him) as my Prophet.',
    source: 'رواه مسلم وأبو داود — حصن المسلم',
    tags: ['faith', 'iman', 'islam', 'morning', 'evening', 'gratitude', 'إيمان', 'إسلام', 'رضا', 'صباح', 'مساء'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-gratitude-help',
    category: 'dua',
    titleAr: 'دعاء الإعانة على الذكر والشكر',
    titleEn: 'Help to Remember and Thank Allah',
    arabic: 'اللَّهُمَّ أَعِنِّي عَلَى ذِكْرِكَ، وَشُكْرِكَ، وَحُسْنِ عِبَادَتِكَ',
    english: 'O Allah, help me to remember You, to thank You, and to worship You in the best way.',
    source: 'رواه أبو داود والنسائي (صحيح) — حصن المسلم',
    tags: ['gratitude', 'thankful', 'worship', 'prayer', 'remembrance', 'شكر', 'ذكر', 'عبادة', 'صلاة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-anxiety-relief',
    category: 'dua',
    titleAr: 'دعاء الهم والحزن',
    titleEn: 'When Feeling Sad or Worried',
    arabic: 'حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ',
    english: 'Allah is sufficient for us, and He is the best Disposer of affairs.',
    source: 'سورة آل عمران 173، رواه البخاري — حصن المسلم',
    tags: ['worry', 'sad', 'fear', 'scared', 'nervous', 'anxious', 'trust', 'قلق', 'حزن', 'خوف', 'توكل'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-difficulty-ease',
    category: 'dua',
    titleAr: 'دعاء تيسير الأمر الصعب',
    titleEn: 'When Something Feels Hard',
    arabic: 'اللَّهُمَّ لَا سَهْلَ إِلَّا مَا جَعَلْتَهُ سَهْلًا، وَأَنْتَ تَجْعَلُ الْحَزْنَ إِذَا شِئْتَ سَهْلًا',
    english: 'O Allah, nothing is easy except what You make easy, and You make the difficult easy whenever You will.',
    source: 'رواه ابن حبان (صحيح) — حصن المسلم',
    tags: ['hard', 'difficult', 'test', 'exam', 'challenge', 'ease', 'صعب', 'امتحان', 'تحدي', 'تيسير'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-breaking-fast',
    category: 'dua',
    titleAr: 'دعاء الإفطار',
    titleEn: 'Breaking the Fast',
    arabic: 'ذَهَبَ الظَّمَأُ، وَابْتَلَّتِ الْعُرُوقُ، وَثَبَتَ الْأَجْرُ إِنْ شَاءَ اللَّهُ',
    english: 'The thirst has gone, the veins are moistened, and the reward is confirmed, if Allah wills.',
    source: 'رواه أبو داود (حسن) — حصن المسلم',
    tags: ['ramadan', 'fasting', 'iftar', 'thirst', 'رمضان', 'صيام', 'إفطار', 'أجر'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-good-news',
    category: 'dua',
    titleAr: 'الذكر عند البشارة والأمر السار',
    titleEn: 'When Receiving Good News',
    arabic: 'الْحَمْدُ لِلَّهِ الَّذِي بِنِعْمَتِهِ تَتِمُّ الصَّالِحَاتُ',
    english: 'All praise is for Allah, by whose favor good things are completed.',
    source: 'رواه ابن ماجه والحاكم (صحيح) — حصن المسلم',
    tags: ['happy', 'joy', 'success', 'win', 'celebration', 'good news', 'فرح', 'نجاح', 'بشارة', 'نعمة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-gathering-end',
    category: 'dua',
    titleAr: 'دعاء كفارة المجلس',
    titleEn: 'Leaving a Gathering',
    arabic: 'سُبْحَانَكَ اللَّهُمَّ وَبِحَمْدِكَ، أَشْهَدُ أَنْ لَا إِلَهَ إِلَّا أَنْتَ، أَسْتَغْفِرُكَ وَأَتُوبُ إِلَيْكَ',
    english: 'Glory be to You, O Allah, and praise be to You. I bear witness that there is none worthy of worship except You. I seek Your forgiveness and repent to You.',
    source: 'رواه الترمذي وأبو داود (صحيح) — حصن المسلم',
    tags: ['gathering', 'class', 'friends', 'goodbye', 'meeting', 'مجلس', 'أصدقاء', 'صف', 'ختام'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'dua-gratitude-to-host',
    category: 'dua',
    titleAr: 'الدعاء لمن أطعمنا أو سقانا',
    titleEn: 'Thanking a Host for a Meal',
    arabic: 'اللَّهُمَّ أَطْعِمْ مَنْ أَطْعَمَنِي، وَاسْقِ مَنْ سَقَانِي',
    english: 'O Allah, feed the one who fed me, and give drink to the one who gave me drink.',
    source: 'رواه مسلم — حصن المسلم',
    tags: ['hospitality', 'guest', 'host', 'sharing', 'water', 'ضيافة', 'ضيف', 'إكرام', 'سقيا'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-smile-charity',
    category: 'hadith',
    titleAr: 'تبسمك في وجه أخيك صدقة',
    titleEn: 'Smiling is Charity',
    arabic: 'تَبَسُّمُكَ فِي وَجْهِ أَخِيكَ لَكَ صَدَقَةٌ',
    english: 'Your smile in the face of your brother is charity for you.',
    source: 'رواه الترمذي (صحيح)',
    tags: ['kindness', 'smile', 'friendship', 'sharing', 'school', 'لطف', 'ابتسامة', 'صداقة', 'صدقة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-kindness-mercy',
    category: 'hadith',
    titleAr: 'الراحمون يرحمهم الرحمن',
    titleEn: 'Mercy to All Creatures',
    arabic: 'الرَّاحِمُونَ يَرْحَمُهُمُ الرَّحْمَنُ، ارْحَمُوا مَنْ فِي الْأَرْضِ يَرْحَمْكُمْ مَنْ فِي السَّمَاءِ',
    english: 'Those who are merciful will be shown mercy by the Most Merciful. Be merciful to those on earth, and the One above the heavens will have mercy upon you.',
    source: 'رواه أبو داود والترمذي (صحيح)',
    tags: ['animals', 'mercy', 'kindness', 'nature', 'pets', 'رحمة', 'حيوانات', 'رفق', 'لطف'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-honesty',
    category: 'hadith',
    titleAr: 'الصدق يهدي إلى البر',
    titleEn: 'Truthfulness Leads to Goodness',
    arabic: 'عَلَيْكُمْ بِالصِّدْقِ، فَإِنَّ الصِّدْقَ يَهْدِي إِلَى الْبِرِّ، وَإِنَّ الْبِرَّ يَهْدِي إِلَى الْجَنَّةِ',
    english: 'Hold fast to truthfulness, for truthfulness leads to righteousness, and righteousness leads to Paradise.',
    source: 'رواه البخاري ومسلم',
    tags: ['honesty', 'truth', 'trust', 'promise', 'صدق', 'أمانة', 'حق'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-love-for-brother',
    category: 'hadith',
    titleAr: 'حب الخير للآخرين',
    titleEn: 'Loving Good for Others',
    arabic: 'لَا يُؤْمِنُ أَحَدُكُمْ حَتَّى يُحِبَّ لِأَخِيهِ مَا يُحِبُّ لِنَفْسِهِ',
    english: 'None of you truly believes until he loves for his brother what he loves for himself.',
    source: 'رواه البخاري ومسلم',
    tags: ['sharing', 'friendship', 'family', 'siblings', 'kindness', 'مشاركة', 'إخوة', 'تعاون', 'أصدقاء'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-gentleness',
    category: 'hadith',
    titleAr: 'إن الله رفيق يحب الرفق',
    titleEn: 'Allah Loves Gentleness',
    arabic: 'إِنَّ اللَّهَ رَفِيقٌ يُحِبُّ الرِّفْقَ فِي الْأَمْرِ كُلِّهِ',
    english: 'Indeed, Allah is gentle and loves gentleness in all matters.',
    source: 'رواه البخاري ومسلم',
    tags: ['gentleness', 'kindness', 'calm', 'soft', 'patience', 'رفق', 'لطف', 'هدوء', 'لين'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-spreading-salam',
    category: 'hadith',
    titleAr: 'إفشاء السلام والمحبة',
    titleEn: 'Spreading Peace (Salam)',
    arabic: 'أَفْشُوا السَّلَامَ بَيْنَكُمْ',
    english: 'Spread the greeting of peace (Salam) among yourselves.',
    source: 'رواه مسلم',
    tags: ['salam', 'greeting', 'peace', 'friends', 'neighbors', 'سلام', 'تحية', 'محبة', 'أصدقاء'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-honoring-parents',
    category: 'hadith',
    titleAr: 'بر الوالدين',
    titleEn: 'Honoring Parents',
    arabic: 'رِضَا الرَّبِّ فِي رِضَا الْوَالِدِ، وَسَخَطُ الرَّبِّ فِي سَخَطِ الْوَالِدِ',
    english: 'The pleasure of the Lord lies in the pleasure of the parent, and the displeasure of the Lord lies in the displeasure of the parent.',
    source: 'رواه الترمذي (صحيح)',
    tags: ['parents', 'mom', 'dad', 'respect', 'obedience', 'family', 'بر الوالدين', 'أمي', 'أبي', 'احترام', 'طاعة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-kindness-neighbors',
    category: 'hadith',
    titleAr: 'الإحسان إلى الجار',
    titleEn: 'Being Kind to Neighbors',
    arabic: 'مَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيُحْسِنْ إِلَى جَارِهِ',
    english: 'Whoever believes in Allah and the Last Day should be kind to his neighbor.',
    source: 'رواه مسلم',
    tags: ['neighbor', 'neighbors', 'neighborhood', 'kindness', 'sharing', 'جار', 'جيران', 'إحسان', 'حي'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-mercy-unmerciful',
    category: 'hadith',
    titleAr: 'من لا يرحم لا يُرحم',
    titleEn: 'Show Mercy to Receive Mercy',
    arabic: 'مَنْ لَا يَرْحَمُ لَا يُرْحَمُ',
    english: 'Whoever does not show mercy will not be shown mercy.',
    source: 'رواه البخاري ومسلم',
    tags: ['mercy', 'compassion', 'animals', 'siblings', 'kindness', 'رحمة', 'عطف', 'حيوانات', 'رفق'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-purity-faith',
    category: 'hadith',
    titleAr: 'الطهور شطر الإيمان',
    titleEn: 'Cleanliness is Half of Faith',
    arabic: 'الطُّهُورُ شَطْرُ الْإِيمَانِ',
    english: 'Cleanliness (purity) is half of faith.',
    source: 'رواه مسلم — الأربعين النووية',
    tags: ['clean', 'cleanliness', 'hygiene', 'wudu', 'bath', 'tidy', 'طهارة', 'نظافة', 'وضوء', 'إيمان'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-do-not-get-angry',
    category: 'hadith',
    titleAr: 'لا تغضب',
    titleEn: 'Do Not Get Angry',
    arabic: 'لَا تَغْضَبْ',
    english: 'Do not get angry.',
    source: 'رواه البخاري — الأربعين النووية',
    tags: ['anger', 'angry', 'self-control', 'calm', 'patience', 'غضب', 'حلم', 'صبر', 'هدوء'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-speak-good-or-silent',
    category: 'hadith',
    titleAr: 'قل خيرًا أو اصمت',
    titleEn: 'Speak Good or Stay Silent',
    arabic: 'مَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيَقُلْ خَيْرًا أَوْ لِيَصْمُتْ',
    english: 'Whoever believes in Allah and the Last Day should speak what is good or remain silent.',
    source: 'رواه البخاري ومسلم — الأربعين النووية',
    tags: ['words', 'speech', 'kind words', 'listening', 'manners', 'كلام', 'لسان', 'أدب', 'صمت', 'خير'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-removing-harm',
    category: 'hadith',
    titleAr: 'إماطة الأذى عن الطريق',
    titleEn: 'Removing Harm from the Road',
    arabic: 'وَإِمَاطَةُ الْأَذَى عَنِ الطَّرِيقِ صَدَقَةٌ',
    english: 'And removing something harmful from the road is charity.',
    source: 'رواه البخاري ومسلم',
    tags: ['cleanup', 'litter', 'environment', 'road', 'street', 'park', 'helping', 'نظافة', 'طريق', 'بيئة', 'صدقة', 'مساعدة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-planting-tree',
    category: 'hadith',
    titleAr: 'غرس الشجر صدقة',
    titleEn: 'Planting a Tree is Charity',
    arabic: 'مَا مِنْ مُسْلِمٍ يَغْرِسُ غَرْسًا، أَوْ يَزْرَعُ زَرْعًا، فَيَأْكُلُ مِنْهُ طَيْرٌ أَوْ إِنْسَانٌ أَوْ بَهِيمَةٌ، إِلَّا كَانَ لَهُ بِهِ صَدَقَةٌ',
    english: 'There is no Muslim who plants a tree or sows seeds, and then a bird, a person, or an animal eats from it, except that it is charity for him.',
    source: 'رواه البخاري ومسلم',
    tags: ['plant', 'tree', 'garden', 'nature', 'earth', 'birds', 'farming', 'زراعة', 'شجرة', 'حديقة', 'طبيعة', 'طير', 'صدقة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-eating-etiquette',
    category: 'hadith',
    titleAr: 'آداب الطعام',
    titleEn: 'Eating Etiquette',
    arabic: 'يَا غُلَامُ، سَمِّ اللَّهَ، وَكُلْ بِيَمِينِكَ، وَكُلْ مِمَّا يَلِيكَ',
    english: 'Young boy, mention the name of Allah (say Bismillah), eat with your right hand, and eat from what is nearest to you.',
    source: 'رواه البخاري ومسلم',
    tags: ['eating', 'manners', 'right hand', 'table', 'meal', 'طعام', 'أكل', 'أدب', 'يمين', 'بسم الله'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-intentions',
    category: 'hadith',
    titleAr: 'إنما الأعمال بالنيات',
    titleEn: 'Actions Are by Intentions',
    arabic: 'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى',
    english: 'Actions are judged by intentions, and every person will have what they intended.',
    source: 'رواه البخاري ومسلم — الأربعين النووية',
    tags: ['intention', 'sincerity', 'heart', 'good deeds', 'نية', 'إخلاص', 'عمل', 'قلب'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-helping-brother',
    category: 'hadith',
    titleAr: 'الله في عون العبد',
    titleEn: 'Helping Others Brings Allah’s Help',
    arabic: 'وَاللَّهُ فِي عَوْنِ الْعَبْدِ مَا كَانَ الْعَبْدُ فِي عَوْنِ أَخِيهِ',
    english: 'And Allah is in the aid of the servant as long as the servant is in the aid of his brother.',
    source: 'رواه مسلم — الأربعين النووية',
    tags: ['helping', 'teamwork', 'cooperation', 'kindness', 'community', 'مساعدة', 'تعاون', 'عون', 'أخوة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-thanking-people',
    category: 'hadith',
    titleAr: 'من لا يشكر الناس لا يشكر الله',
    titleEn: 'Thanking People',
    arabic: 'لَا يَشْكُرُ اللَّهَ مَنْ لَا يَشْكُرُ النَّاسَ',
    english: 'He does not thank Allah who does not thank people.',
    source: 'رواه أبو داود والترمذي (صحيح)',
    tags: ['thank you', 'gratitude', 'manners', 'appreciation', 'شكر', 'امتنان', 'ناس', 'أدب'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-seeking-knowledge',
    category: 'hadith',
    titleAr: 'تسهيل طريق العلم',
    titleEn: 'The Path of Knowledge',
    arabic: 'مَنْ سَلَكَ طَرِيقًا يَلْتَمِسُ فِيهِ عِلْمًا، سَهَّلَ اللَّهُ لَهُ بِهِ طَرِيقًا إِلَى الْجَنَّةِ',
    english: 'Whoever follows a path in pursuit of knowledge, Allah will make easy for him a path to Paradise.',
    source: 'رواه مسلم',
    tags: ['knowledge', 'school', 'learning', 'books', 'study', 'علم', 'تعلم', 'مدرسة', 'قراءة'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-good-character',
    category: 'hadith',
    titleAr: 'أثقل شيء في الميزان حسن الخلق',
    titleEn: 'Good Character',
    arabic: 'إِنَّ مِنْ أَحَبِّكُمْ إِلَيَّ وَأَقْرَبِكُمْ مِنِّي مَجْلِسًا يَوْمَ الْقِيَامَةِ أَحَاسِنَكُمْ أَخْلَاقًا',
    english: 'The most beloved of you to me and the closest to me in seating on the Day of Resurrection are those of you with the best character.',
    source: 'رواه الترمذي (صحيح)',
    tags: ['character', 'manners', 'respect', 'kindness', 'أخلاق', 'أدب', 'خلق', 'احترام'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-sharing-food',
    category: 'hadith',
    titleAr: 'البركة في مشاركة الطعام',
    titleEn: 'Blessing in Sharing Food',
    arabic: 'طَعَامُ الْوَاحِدِ يَكْفِي الِاثْنَيْنِ، وَطَعَامُ الِاثْنَيْنِ يَكْفِي الْأَرْبَعَةَ',
    english: 'The food of one person is enough for two, and the food of two is enough for four.',
    source: 'رواه مسلم',
    tags: ['sharing', 'food', 'generosity', 'meal', 'friends', 'مشاركة', 'طعام', 'كرم', 'بركة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-modesty-hayaa',
    category: 'hadith',
    titleAr: 'الحياء من الإيمان',
    titleEn: 'Modesty is Part of Faith',
    arabic: 'الْحَيَاءُ شُعْبَةٌ مِنَ الْإِيمَانِ',
    english: 'Modesty (Hayaa) is a branch of faith.',
    source: 'رواه البخاري ومسلم',
    tags: ['modesty', 'humility', 'manners', 'respect', 'حياء', 'أدب', 'إيمان', 'تواضع'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-good-word-charity',
    category: 'hadith',
    titleAr: 'الكلمة الطيبة صدقة',
    titleEn: 'A Kind Word is Charity',
    arabic: 'وَالْكَلِمَةُ الطَّيِّبَةُ صَدَقَةٌ',
    english: 'And a kind word is charity.',
    source: 'رواه البخاري ومسلم',
    tags: ['kind words', 'compliment', 'encouragement', 'speech', 'friendship', 'كلمة طيبة', 'لطف', 'صدقة', 'تشجيع'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-strong-believer',
    category: 'hadith',
    titleAr: 'المؤمن القوي',
    titleEn: 'Strength & Determination',
    arabic: 'الْمُؤْمِنُ الْقَوِيُّ خَيْرٌ وَأَحَبُّ إِلَى اللَّهِ مِنَ الْمُؤْمِنِ الضَّعِيفِ، وَفِي كُلٍّ خَيْرٌ',
    english: 'The strong believer is better and more beloved to Allah than the weak believer, while there is good in both.',
    source: 'رواه مسلم',
    tags: ['strength', 'courage', 'sports', 'health', 'confidence', 'effort', 'قوة', 'شجاعة', 'رياضة', 'صحة', 'همة'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-true-strength',
    category: 'hadith',
    titleAr: 'الشديد الذي يملك نفسه عند الغضب',
    titleEn: 'True Strength is Self-Control',
    arabic: 'لَيْسَ الشَّدِيدُ بِالصُّرَعَةِ، إِنَّمَا الشَّدِيدُ الَّذِي يَمْلِكُ نَفْسَهُ عِنْدَ الْغَضَبِ',
    english: 'The strong person is not the one who overcomes others by wrestling; rather, the strong person is the one who controls himself when angry.',
    source: 'رواه البخاري ومسلم',
    tags: ['anger', 'self-control', 'strength', 'patience', 'calm', 'غضب', 'قوة', 'صبر', 'تحكم'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-visiting-sick-reward',
    category: 'hadith',
    titleAr: 'فضل عيادة المريض',
    titleEn: 'Visiting the Sick',
    arabic: 'عُودُوا الْمَرِيضَ، وَأَطْعِمُوا الْجَائِعَ',
    english: 'Visit the sick and feed the hungry.',
    source: 'رواه البخاري',
    tags: ['sick', 'charity', 'hungry', 'care', 'kindness', 'مريض', 'عيادة', 'طعام', 'إطعام', 'رحمة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-helping-weak-animals',
    category: 'hadith',
    titleAr: 'الرحمة بالحيوان',
    titleEn: 'Kindness to Every Living Creature',
    arabic: 'فِي كُلِّ كَبِدٍ رَطْبَةٍ أَجْرٌ',
    english: 'In showing kindness to every living creature there is a reward.',
    source: 'رواه البخاري ومسلم',
    tags: ['animals', 'pets', 'cat', 'dog', 'bird', 'water', 'mercy', 'حيوانات', 'قطة', 'طير', 'أجر', 'رحمة'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-quran-best',
    category: 'hadith',
    titleAr: 'فضل تعلم القرآن وتعليمه',
    titleEn: 'Learning & Teaching the Quran',
    arabic: 'خَيْرُكُمْ مَنْ تَعَلَّمَ الْقُرْآنَ وَعَلَّمَهُ',
    english: 'The best of you are those who learn the Quran and teach it.',
    source: 'رواه البخاري',
    tags: ['quran', 'reading', 'memorizing', 'learning', 'mosque', 'قرآن', 'تلاوة', 'حفظ', 'تعلم'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-believers-building',
    category: 'hadith',
    titleAr: 'المؤمن للمؤمن كالبنيان',
    titleEn: 'Supporting One Another',
    arabic: 'الْمُؤْمِنُ لِلْمُؤْمِنِ كَالْبُنْيَانِ يَشُدُّ بَعْضُهُ بَعْضًا',
    english: 'A believer to another believer is like a building whose different parts reinforce each other.',
    source: 'رواه البخاري ومسلم',
    tags: ['teamwork', 'unity', 'friendship', 'community', 'helping', 'تعاون', 'أخوة', 'بنيان', 'أصدقاء'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-respecting-elders',
    category: 'hadith',
    titleAr: 'رحمة الصغير وتوقير الكبير',
    titleEn: 'Caring for Younger & Respecting Elders',
    arabic: 'لَيْسَ مِنَّا مَنْ لَمْ يَرْحَمْ صَغِيرَنَا وَيُوَقِّرْ كَبِيرَنَا',
    english: 'He is not one of us who does not show mercy to our young ones and respect to our elders.',
    source: 'رواه الترمذي (صحيح)',
    tags: ['grandparents', 'elders', 'respect', 'younger', 'siblings', 'family', 'جد', 'جدة', 'احترام', 'صغير', 'كبير', 'رحمة'],
    ageBands: ['early', 'middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-moderation-eating',
    category: 'hadith',
    titleAr: 'الاعتدال في الطعام',
    titleEn: 'Moderation in Eating',
    arabic: 'مَا مَلَأَ آدَمِيٌّ وِعَاءً شَرًّا مِنْ بَطْنٍ، بِحَسْبِ ابْنِ آدَمَ أُكُلَاتٌ يُقِمْنَ صُلْبَهُ',
    english: 'A human being fills no worse vessel than his stomach. A few morsels are enough to keep his back straight.',
    source: 'رواه الترمذي وابن ماجه (صحيح)',
    tags: ['moderation', 'health', 'food', 'eating', 'balance', 'اعتدال', 'صحة', 'طعام', 'أكل'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
  {
    id: 'hadith-patience-blessing',
    category: 'hadith',
    titleAr: 'عجبًا لأمر المؤمن',
    titleEn: 'Gratitude and Patience',
    arabic: 'عَجَبًا لِأَمْرِ الْمُؤْمِنِ، إِنَّ أَمْرَهُ كُلَّهُ خَيْرٌ، إِنْ أَصَابَتْهُ سَرَّاءُ شَكَرَ فَكَانَ خَيْرًا لَهُ، وَإِنْ أَصَابَتْهُ ضَرَّاءُ صَبَرَ فَكَانَ خَيْرًا لَهُ',
    english: 'How wonderful is the affair of the believer, for all of his affairs are good: if something joyful happens to him, he is grateful and that is good for him; and if something difficult happens to him, he is patient and that is good for him.',
    source: 'رواه مسلم',
    tags: ['patience', 'gratitude', 'resilience', 'hope', 'optimism', 'صبر', 'شكر', 'أمل', 'خير'],
    ageBands: ['middle', 'older'],
    enabled: true,
  },
];

export function defaultServerConfig(alibabaBaseUrl?: string): ServerConfig {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    routing: {
      alibabaBaseUrl: alibabaBaseUrl || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      geminiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      bedrockRegion: 'eu-central-1',
      bflBaseUrl: 'https://api.eu.bfl.ai/v1',
      recraftBaseUrl: 'https://external.api.recraft.ai/v1',
      inworldBaseUrl: 'https://api.inworld.ai',
      outlineProvider: 'gemini',
      outlineModel: 'gemini-3.8-flash',
      storyProvider: 'gemini',
      storyModel: 'gemini-3.8-flash',
      coverProvider: 'gemini',
      coverModel: 'gemini-3.1-flash-image',
      pageImageProvider: 'gemini',
      pageImageModel: 'gemini-2.5-flash-image',
      pageSpotImageProvider: 'gemini',
      pageSpotImageModel: 'gemini-2.5-flash-image',
      ttsProvider: 'gemini',
      ttsModel: 'gemini-2.5-flash-preview-tts',
      sttProvider: 'gemini',
      sttModel: 'gemini-3.8-flash',
      skillCompileProvider: 'gemini',
      skillCompileModel: 'gemini-3.8-flash',
      geminiThinkingBudget: 0,
      geminiThinkingLevel: 'LOW',
      allowedModels: [
        'qwen4-max',
        'qwen3.8-max',
        'qwen3.8-flash',
        'qwen3.7-plus',
        'qwen3.7-max',
        'qwen3.6-flash',
        'auto',
        'wan2.7-image-pro',
        'wan2.7-image',
        'qwen-image-3.0-pro',
        'qwen-audio-3.0-tts-plus',
        'qwen-audio-3.0-asr-flash',
        'gemini-3.8-flash',
        'gemini-2.5-flash-preview-tts',
        'gemini-3.1-flash-image',
        'gemini-2.5-flash-image',
        'global.amazon.ergo-1.0',
        'global.anthropic.claude-sonnet-4-5-20250929-v1:0',
        'global.anthropic.claude-haiku-4-5-20251001-v1:0',
        'global.anthropic.claude-sonnet-5-5',
        'global.anthropic.claude-haiku-5-5',
        'flux-2-klein-9b',
        'flux-2-klein-4b',
        'flux-2-pro',
        'recraftv4_1_flash',
        'recraftv4',
        'recraftv4_pro',
        'recraftv3',
        'inworld-tts-2-flash',
        'inworld-tts-2',
      ],
    },
    capabilities: { ...DEFAULT_AI_CAPABILITIES },
    policy: { ...DEFAULT_SAFETY_POLICY },
    builtinSkills: [
      {
        id: 'muslim-kids-values',
        name: 'Muslim Kids Values & Adab',
        description: 'Warm Islamic values, modest attire, honesty, kindness, and never depicting prophets.',
        enabled: true,
        appliesTo: ['outline', 'story', 'cover'],
        languages: ['ar', 'en'],
        body: 'Keep stories warm, hopeful, and respectful to Muslim children. Show adab naturally through actions. Never depict prophets or religious figures. Keep clothing modest and age-appropriate.',
      },
      {
        id: 'classroom-learning-focus',
        name: 'Classroom Discussion & Learning',
        description: 'Weaves gentle comprehension questions and vocabulary repetition into classroom stories.',
        enabled: true,
        appliesTo: ['outline', 'story'],
        languages: ['ar', 'en'],
        body: 'Reinforce the target learning goal organically through dialogue and story events rather than lecturing. End with 2 short, joyful reflection questions for the teacher or parent to ask aloud.',
      },
      {
        id: 'arabic-tashkeel',
        name: 'Arabic Tashkeel & Clarity',
        description: 'Clean Modern Standard Arabic with age-appropriate diacritics.',
        enabled: true,
        appliesTo: ['story'],
        languages: ['ar'],
        body: 'Write natural, vivid Modern Standard Arabic suitable for read-aloud. Apply clear, accurate tashkeel for younger readers without cluttering readability.',
      },
    ],
    verifiedReferences: DEFAULT_VERIFIED_REFERENCES,
    features: {
      allowCustomSkills: true,
      maxActiveCustomSkillsPerBook: 3,
      allowDuaToggle: true,
      allowHadithToggle: true,
    },
  };
}

export function matchVerifiedReferences(
  references: VerifiedReferenceEntry[],
  options: {
    includeDua?: boolean;
    includeHadith?: boolean;
    queryText?: string;
    ageBand?: AgeBand;
    maxEntries?: number;
  },
): VerifiedReferenceEntry[] {
  const { includeDua, includeHadith, queryText = '', ageBand, maxEntries = 2 } = options;
  if (!includeDua && !includeHadith) return [];

  const q = queryText.toLowerCase();
  const candidates = references.filter((ref) => {
    if (!ref.enabled) return false;
    if (ref.category === 'dua' && !includeDua) return false;
    if (ref.category === 'hadith' && !includeHadith) return false;
    if (ageBand && !ref.ageBands.includes(ageBand)) return false;
    return true;
  });

  const scored = candidates.map((ref) => {
    let score = 0;
    for (const tag of ref.tags) {
      if (q.includes(tag.toLowerCase())) score += 3;
    }
    return { ref, score };
  });

  scored.sort((a, b) => b.score - a.score || a.ref.id.localeCompare(b.ref.id));

  const picked: VerifiedReferenceEntry[] = [];
  if (includeDua) {
    const bestDua = scored.find((s) => s.ref.category === 'dua');
    if (bestDua) picked.push(bestDua.ref);
  }
  if (includeHadith && picked.length < maxEntries) {
    const bestHadith = scored.find((s) => s.ref.category === 'hadith');
    if (bestHadith) picked.push(bestHadith.ref);
  }
  return picked.slice(0, maxEntries);
}
