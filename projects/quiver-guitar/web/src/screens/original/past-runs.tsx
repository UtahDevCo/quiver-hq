import { useEffect, useState } from 'react';
import { listSongTranscriptions, type TranscriptionRun } from '@/api/client.ts';
import { dollars, plural } from '@/lib/music-text.ts';
import { Panel } from '@/ui/panel.tsx';
import { getModelMeta } from '@/utils/aiProviders.ts';

const day = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

export function PastRuns({ songId, onClose }: { songId: string; onClose: () => void }) {
  const [runs, setRuns] = useState<TranscriptionRun[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    listSongTranscriptions(songId)
      .then((r) => setRuns(r ?? []))
      .catch(() => setFailed(true));
  }, [songId]);
  return (
    <Panel title="Past runs" onClose={onClose}>
      {failed && <p role="alert">The list didn’t load. Close this and open it again.</p>}
      {runs?.length === 0 && <p>This song hasn’t been transcribed yet.</p>}
      {runs?.map((r) => (
        <div key={r.id} className="border-t-2 border-navy py-3 leading-normal">
          <b className="block font-extrabold">{getModelMeta(r.model).shortLabel}</b>
          {day.format(new Date(r.createdAt))}. {dollars(r.estimatedCostUsd)}
          {r.status === 'error' ? `. It didn’t finish. ${r.errorMessage ?? ''}` : `, ${plural(r.measureCount, 'bar')}.`}
        </div>
      ))}
    </Panel>
  );
}
