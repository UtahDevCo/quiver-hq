import { openAccount } from '@/lib/router.ts';
import type { AiModel } from '@/state/use-ai-model.ts';

export function ModelPicker({ ai }: { ai: AiModel }) {
  if (!ai.loaded) return null;
  if (ai.choices.length === 0) {
    return (
      <button type="button" onClick={() => openAccount()} className="btn-quiet px-3">
        Add an AI key to transcribe
      </button>
    );
  }
  return (
    <label className="flex items-center gap-2.5">
      Using
      <select value={ai.modelId} onChange={(e) => void ai.choose(e.target.value)} className="field font-bold">
        {!ai.hasKey && <option value={ai.modelId}>Choose a model</option>}
        {ai.choices.map((m) => (
          <option key={m.id} value={m.id}>
            {m.shortLabel}
          </option>
        ))}
      </select>
    </label>
  );
}
