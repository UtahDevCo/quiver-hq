import { useEffect, useState } from 'react';
import { getAppSettings, getTranscriptionEstimate, updateAppSettings, type AppSettingsResponse } from '@/api/client.ts';
import {
  AI_MODELS,
  buildModelUpdatePayload,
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
  const hasKey = hasProviderApiKey(settings, getModelMeta(modelId).provider);
  const [perPage, setPerPage] = useState<number | null>(null);
  useEffect(() => {
    setPerPage(null);
    if (!hasKey) return;
    let live = true;
    getTranscriptionEstimate(modelId)
      .then((e) => live && setPerPage(e.costPerPageUsd))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [modelId, hasKey]);
  const choices = AI_MODELS.filter((m) => hasProviderApiKey(settings, m.provider));
  return {
    loaded: settings !== null,
    error,
    modelId,
    choices,
    hasKey,
    /** Null until the estimate has loaded. */
    costFor: (pages: number) => (perPage === null ? null : pages * perPage),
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
