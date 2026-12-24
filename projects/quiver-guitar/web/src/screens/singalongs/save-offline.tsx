import { useEffect, useState } from 'react';
import type { Singalong } from '@/api/client.ts';
import { plural } from '@/lib/music-text.ts';
import { useStored } from '@/lib/storage.ts';
import { appBytesToSave, canSaveOffline } from '@/offline/app-cache.ts';
import { setBytes } from '@/offline/downloads.ts';
import { dateLabel, KEEP_CHOICES, sizeLabel, type KeepFor } from '@/offline/keep-for.ts';
import type { SingalongDocument } from '@/state/use-singalong.ts';
import { Link } from '@/ui/link.tsx';

const PANEL = 'bg-blue px-8 py-5 max-sm:px-[18px]';
const isAppleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const onHomeScreen = window.matchMedia('(display-mode: standalone)').matches;

export function SaveOffline({ doc, set }: { doc: SingalongDocument; set: Singalong }) {
  const [declined, setDeclined] = useStored(`offline-declined:${set.code}`, false);
  const [changing, setChanging] = useState(false);
  const [saving, setSaving] = useState<KeepFor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appBytes, setAppBytes] = useState<number | null>(null);
  useEffect(() => {
    if (!canSaveOffline) return;
    appBytesToSave()
      .then(setAppBytes)
      .catch(() => setAppBytes(null));
  }, [doc.download]);

  if (!canSaveOffline) return null;
  const { download } = doc;
  if (download && !changing) {
    return (
      <section aria-label="Offline copy" role="status" className={`${PANEL} flex flex-wrap items-center gap-x-6`}>
        <p className="py-2 text-[18px] leading-snug">
          <b>Saved on this device</b> until {dateLabel(download.keptUntil)}. It works without a signal.
        </p>
        <button type="button" onClick={() => setChanging(true)} className="btn-quiet">
          Change how long
        </button>
        <Link href="/downloads" className="btn-quiet flex items-center">
          Manage downloads
        </Link>
      </section>
    );
  }
  if (declined && !changing) {
    return (
      <div className={`${PANEL} py-1`}>
        <button type="button" onClick={() => setChanging(true)} className="btn-quiet">
          Save for offline
        </button>
      </div>
    );
  }
  const save = async (choice: KeepFor) => {
    setSaving(choice);
    setError(null);
    try {
      await doc.save(choice);
      setChanging(false);
    } catch (e) {
      const full = (e as Error).name === 'QuotaExceededError';
      setError(full ? 'This device is out of space. Free some up, then try again.' : 'Check your connection, then try again.');
    } finally {
      setSaving(null);
    }
  };
  const cancel = () => {
    setChanging(false);
    if (!download) setDeclined(true);
  };
  return (
    <section aria-labelledby="save-offline" className={PANEL}>
      <h2 id="save-offline" className="type-heading text-[28px]">
        {download ? 'Keep it for how long?' : 'Going somewhere with no signal?'}
      </h2>
      <p className="mt-1.5 mb-4 max-w-[60ch] text-[18px] leading-snug">
        {download
          ? 'The time starts again from now.'
          : `Save ${set.songs.length === 1 ? 'this song' : `these ${plural(set.songs.length, 'song')}`} on this device. ${appBytes === null ? '' : `It takes about ${sizeLabel(setBytes(set) + appBytes)}. `}Choose how long to keep ${set.songs.length === 1 ? 'it' : 'them'}.`}
      </p>
      <div className="grid max-w-[640px] grid-cols-4 gap-1 max-sm:grid-cols-2">
        {KEEP_CHOICES.map((c) => (
          <button key={c.id} type="button" disabled={saving !== null} onClick={() => void save(c.id)} className="btn-second px-2">
            {saving === c.id ? 'Saving' : c.label}
          </button>
        ))}
      </div>
      {isAppleTouch && !onHomeScreen && (
        <p className="mt-3 max-w-[60ch] leading-snug">
          Safari can clear this after a week without a visit. To keep it longer, add this page to your Home Screen, open it there and save it again.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 max-w-[640px] bg-pink p-3 font-semibold">
          It didn’t save. {error}
        </p>
      )}
      <button type="button" onClick={cancel} className="btn-quiet mt-2">
        {download ? 'Cancel' : 'Not now'}
      </button>
    </section>
  );
}
