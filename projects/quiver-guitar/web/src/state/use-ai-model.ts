import { useEffect, useState } from 'react';
import { getAppSettings, updateAppSettings, type AppSettingsResponse } from '@/api/client.ts';
import {
  AI_MODELS,
  buildModelUpdatePayload,
  estimatePerPageCostUsd,
  getActiveModelId,
  getModelMeta,
  hasProviderApiKey,
} from '@/utils/aiProviders.ts';

/** The model that reads PDFs, limited to providers with a saved key. */
export function useAiModel() {
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getAppSettings()
      .then(setSettings)
      .catch((e: Error) => setError(e.message));
  }, []);
  const modelId = getActiveModelId(settings);
  const choices = AI_MODELS.filter((m) => hasProviderApiKey(settings, m.provider));
  return {
    loaded: settings !== null,
    error,
    modelId,
    choices,
    hasKey: hasProviderApiKey(settings, getModelMeta(modelId).provider),
    costFor: (pages: number) => pages * estimatePerPageCostUsd(modelId),
    choose: async (id: string) => {
      setError(null);
      try {
        setSettings(await updateAppSettings(buildModelUpdatePayload(id)));
      } catch (e) {
        setError((e as Error).message);
      }
    },
  };
}

export type AiModel = ReturnType<typeof useAiModel>;
