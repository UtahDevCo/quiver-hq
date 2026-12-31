export type AIProvider = 'gemini' | 'claude' | 'openai';

export interface AIProviderMeta {
  id: AIProvider;
  name: string;
  shortName: string;
  keyPlaceholder: string;
  defaultModel: string;
  keyHint: string;
}

export interface AIModelOption {
  id: string;
  provider: AIProvider;
  label: string;
  shortLabel: string;
}

export const DEFAULT_AI_PROVIDER: AIProvider = 'gemini';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-6';
export const DEFAULT_OPENAI_MODEL = 'gpt-4.1';

export const AI_PROVIDERS: AIProviderMeta[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    keyPlaceholder: 'AIza...',
    defaultModel: DEFAULT_GEMINI_MODEL,
    keyHint: 'Google AI Studio API key',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    keyPlaceholder: 'sk-ant-...',
    defaultModel: DEFAULT_CLAUDE_MODEL,
    keyHint: 'Anthropic Console API key',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    keyPlaceholder: 'sk-...',
    defaultModel: DEFAULT_OPENAI_MODEL,
    keyHint: 'OpenAI Platform API key',
  },
];

export const AI_MODELS: AIModelOption[] = [
  // Google Gemini
  {
    id: 'gemini-helium',
    provider: 'gemini',
    label: 'Gemini Helium (Default · Recommended)',
    shortLabel: 'Gemini Helium',
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4 Hydrogen',
  },
  {
    id: 'gemini-4-neon',
    provider: 'gemini',
    label: 'Gemini 4 Neon (Frontier · High Accuracy)',
    shortLabel: 'Gemini 4 Neon',
  },
  {
    id: 'gemini-4-argon',
    provider: 'gemini',
    label: 'Gemini 4 Argon (Frontier · Efficient)',
    shortLabel: 'Gemini 4 Argon',
  },
  {
    id: 'gemini-4-carbon',
    provider: 'gemini',
    label: 'Gemini 4 Carbon (Max Reasoning)',
    shortLabel: 'Gemini 4 Carbon',
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash (Budget · Fast)',
    shortLabel: 'Gemini 3.8 Flash',
  },
  // Anthropic Claude
  {
    id: 'claude-sonnet-4-6',
    provider: 'claude',
    label: 'Claude Sonnet 4.6 (Balanced · High Vision Accuracy)',
    shortLabel: 'Claude Sonnet 4.6',
  },
  {
    id: 'claude-opus-4-6',
    provider: 'claude',
    label: 'Claude Opus 4.6 (Frontier · Max Reasoning)',
    shortLabel: 'Claude Opus 4.6',
  },
  {
    id: 'claude-haiku-4-5',
    provider: 'claude',
    label: 'Claude Haiku 4.5 (Budget · Fast)',
    shortLabel: 'Claude Haiku 4.5',
  },
  // OpenAI
  {
    id: 'gpt-4.1',
    provider: 'openai',
    label: 'GPT-4.1 (Default · Accurate Vision)',
    shortLabel: 'GPT-4.1',
  },
  {
    id: 'gpt-4o',
    provider: 'openai',
    label: 'GPT-4o (Multimodal · Flagship)',
    shortLabel: 'GPT-4o',
  },
  {
    id: 'gpt-4.1-mini',
    provider: 'openai',
    label: 'GPT-4.1 Mini (Budget · Fast)',
    shortLabel: 'GPT-4.1 Mini',
  },
];

export function getModelsForProvider(provider: AIProvider): AIModelOption[] {
  return AI_MODELS.filter((m) => m.provider === provider);
}

export function getModelMeta(modelId?: string | null): AIModelOption {
  const normalized = (modelId || '').trim().toLowerCase();
  const exact = AI_MODELS.find((m) => m.id === normalized);
  if (exact) return exact;

  // Fallback heuristics
  if (normalized.includes('hydrogen')) return AI_MODELS.find((m) => m.id === 'gemini-4-hydrogen')!;
  if (normalized.includes('carbon')) return AI_MODELS.find((m) => m.id === 'gemini-4-carbon')!;
  if (normalized.includes('argon')) return AI_MODELS.find((m) => m.id === 'gemini-4-argon')!;
  if (normalized.includes('neon')) return AI_MODELS.find((m) => m.id === 'gemini-4-neon')!;
  if (normalized.includes('3.8-flash')) return AI_MODELS.find((m) => m.id === 'gemini-3.8-flash')!;
  if (normalized.includes('opus')) return AI_MODELS.find((m) => m.id === 'claude-opus-4-6')!;
  if (normalized.includes('haiku')) return AI_MODELS.find((m) => m.id === 'claude-haiku-4-5')!;
  if (normalized.includes('claude') || normalized.includes('sonnet')) {
    return AI_MODELS.find((m) => m.id === 'claude-sonnet-4-6')!;
  }
  if (normalized.includes('4.1-mini') || normalized.includes('mini')) {
    return AI_MODELS.find((m) => m.id === 'gpt-4.1-mini')!;
  }
  if (normalized.includes('4o')) return AI_MODELS.find((m) => m.id === 'gpt-4o')!;
  if (normalized.includes('gpt')) return AI_MODELS.find((m) => m.id === 'gpt-4.1')!;

  return AI_MODELS[0];
}

export interface ProviderSettingsLike {
  hasGeminiApiKey?: boolean;
  hasClaudeApiKey?: boolean;
  hasOpenaiApiKey?: boolean;
  activeProvider?: AIProvider | string;
  activeModel?: string;
  geminiModel?: string;
  claudeModel?: string;
  openaiModel?: string;
}

export function hasProviderApiKey(
  settings: ProviderSettingsLike | null | undefined,
  provider: AIProvider,
): boolean {
  if (!settings) return false;
  if (provider === 'claude') return Boolean(settings.hasClaudeApiKey);
  if (provider === 'openai') return Boolean(settings.hasOpenaiApiKey);
  return Boolean(settings.hasGeminiApiKey);
}

export function getActiveProvider(settings: ProviderSettingsLike | null | undefined): AIProvider {
  const raw = settings?.activeProvider;
  if (raw === 'gemini' || raw === 'claude' || raw === 'openai') {
    return raw;
  }
  if (settings?.activeModel) {
    return getModelMeta(settings.activeModel).provider;
  }
  return DEFAULT_AI_PROVIDER;
}

export function getModelForProvider(
  settings: ProviderSettingsLike | null | undefined,
  provider: AIProvider,
): string {
  if (provider === 'claude') {
    return settings?.claudeModel || DEFAULT_CLAUDE_MODEL;
  }
  if (provider === 'openai') {
    return settings?.openaiModel || DEFAULT_OPENAI_MODEL;
  }
  return settings?.geminiModel || DEFAULT_GEMINI_MODEL;
}

export function getActiveModelId(settings: ProviderSettingsLike | null | undefined): string {
  if (settings?.activeModel) {
    return settings.activeModel;
  }
  const provider = getActiveProvider(settings);
  return getModelForProvider(settings, provider);
}

export function buildModelUpdatePayload(modelId: string): {
  activeProvider: AIProvider;
  geminiModel?: string;
  claudeModel?: string;
  openaiModel?: string;
} {
  const meta = getModelMeta(modelId);
  if (meta.provider === 'claude') {
    return { activeProvider: 'claude', claudeModel: meta.id };
  }
  if (meta.provider === 'openai') {
    return { activeProvider: 'openai', openaiModel: meta.id };
  }
  return { activeProvider: 'gemini', geminiModel: meta.id };
}
