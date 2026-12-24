import { useEffect, useState, type FormEvent } from 'react';
import { getAppSettings, getTranscriptionSpend, updateAppSettings, type AppSettingsResponse, type UpdateAppSettingsPayload } from '@/api/client.ts';
import { dollars } from '@/lib/music-text.ts';
import { useSession } from '@/state/session.tsx';
import { Message } from '@/ui/message.tsx';
import {
  AI_PROVIDERS,
  getActiveProvider,
  getModelForProvider,
  getModelsForProvider,
  hasProviderApiKey,
  type AIProvider,
  type AIProviderMeta,
} from '@/utils/aiProviders.ts';

const KEY_HINTS: Record<AIProvider, string> = {
  gemini: 'Paste a Google AI Studio key',
  claude: 'Paste an Anthropic Console key',
  openai: 'Paste an OpenAI Platform key',
};
const keyField = (id: AIProvider) => `${id}ApiKey` as const;
const modelField = (id: AIProvider) => `${id}Model` as const;

export function AiKeys() {
  const { signedIn } = useSession();
  const [settings, setSettings] = useState<AppSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [spend, setSpend] = useState<{ songsUsd: number; contentsUsd: number } | null>(null);

  useEffect(() => {
    if (!signedIn) {
      setSettings(null);
      setSpend(null);
      return;
    }
    getAppSettings()
      .then(setSettings)
      .catch((e: Error) => setError(e.message));
    getTranscriptionSpend().then(setSpend).catch(() => undefined);
  }, [signedIn]);

  const save = async (payload: UpdateAppSettingsPayload): Promise<boolean> => {
    setError(null);
    try {
      setSettings(await updateAppSettings(payload));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  return (
    <main className="min-w-0 flex-1 px-8 pt-8 pb-12 max-sm:px-[18px]">
      <h2 className="type-heading text-page">AI keys</h2>
      <p className="mt-1.5 mb-5 max-w-[68ch] leading-normal">
        Transcribing PDFs runs on your own key. Keys are encrypted before they’re stored and are never sent back to your browser.
      </p>
      {error && (
        <div className="mb-5">
          <Message title="That key didn’t work">{error}</Message>
        </div>
      )}
      {AI_PROVIDERS.map((p) => (
        <Provider key={p.id} provider={p} settings={settings} enabled={signedIn && settings !== null} save={save} />
      ))}
      {spend && (
        <p className="border-t-3 border-navy pt-3 leading-normal">
          <b className="font-extrabold">Used so far: {dollars(spend.songsUsd + spend.contentsUsd)}.</b> Songs {dollars(spend.songsUsd)}, reading songbook contents{' '}
          {dollars(spend.contentsUsd)}. This is worked out from list prices, so check your provider’s bill for the exact amount.
        </p>
      )}
      {!signedIn && <p className="mt-2 bg-pink p-[18px] font-semibold">Sign in first. Keys are saved to your account.</p>}
    </main>
  );
}

interface ProviderProps {
  provider: AIProviderMeta;
  settings: AppSettingsResponse | null;
  enabled: boolean;
  save: (payload: UpdateAppSettingsPayload) => Promise<boolean>;
}

function Provider({ provider, settings, enabled, save }: ProviderProps) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const { id, name } = provider;
  const saved = hasProviderApiKey(settings, id);
  const active = saved && getActiveProvider(settings) === id;
  const run = async (payload: UpdateAppSettingsPayload) => {
    setBusy(true);
    const ok = await save(payload);
    setBusy(false);
    return ok;
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (key.trim() && (await run({ [keyField(id)]: key.trim(), activeProvider: id }))) setKey('');
  };
  return (
    <section aria-label={name} className="border-t-3 border-navy pt-3 pb-6">
      <div className="flex min-h-12 items-center gap-4">
        <h3 className="text-row font-extrabold">{name}</h3>
        <span>{saved ? 'Key saved' : 'No key yet'}</span>
        {saved && (
          <button
            type="button"
            aria-pressed={active}
            disabled={busy}
            onClick={() => void run({ activeProvider: id })}
            className={`ml-auto min-h-12 border-2 border-navy px-4 font-extrabold ${active ? 'bg-navy text-white' : 'bg-white'}`}
          >
            {active ? 'In use' : 'Use this one'}
          </button>
        )}
      </div>
      <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-3">
        <label className="min-w-[220px] flex-1 font-semibold">
          Model
          <select
            disabled={!enabled || busy}
            value={getModelForProvider(settings, id)}
            onChange={(e) => void run({ [modelField(id)]: e.target.value })}
            className="field mt-1 w-full font-bold"
          >
            {getModelsForProvider(id).map((m) => (
              <option key={m.id} value={m.id}>
                {m.shortLabel}
              </option>
            ))}
          </select>
        </label>
        {saved ? (
          <button type="button" disabled={busy} onClick={() => void run({ [keyField(id)]: '' })} className="btn-quiet">
            Remove key
          </button>
        ) : (
          <>
            <label className="min-w-[220px] flex-[1.3] font-semibold">
              Key
              <input
                type="password"
                autoComplete="off"
                disabled={!enabled || busy}
                placeholder={KEY_HINTS[id]}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="field mt-1 w-full"
              />
            </label>
            <button type="submit" disabled={!enabled || busy || !key.trim()} className="btn-second min-h-12">
              Save key
            </button>
          </>
        )}
      </form>
    </section>
  );
}
