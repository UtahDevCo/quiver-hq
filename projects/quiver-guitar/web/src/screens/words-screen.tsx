import { useState } from 'react';
import type { SongAST } from '@music-core';
import { placeWords } from '@/lib/place-words.ts';
import { navigate, songPath } from '@/lib/router.ts';
import { hasWords } from '@/lib/song-shape.ts';
import type { SongDocument } from '@/state/song-document.ts';
import { useWordDraft } from '@/state/use-word-draft.ts';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Message } from '@/ui/message.tsx';
import { PasteStep } from './words/paste-step.tsx';
import { TapStep } from './words/tap-step.tsx';

export function WordsScreen({ doc, song }: { doc: SongDocument; song: SongAST }) {
  const draft = useWordDraft(song);
  const { syllables, taps } = draft;
  const [tapping, setTapping] = useState(taps.length > 0);
  const [state, setState] = useState<'idle' | 'confirming' | 'saving'>('idle');
  const partial = taps.length < syllables.length;
  const save = async () => {
    if (partial && hasWords(song) && state !== 'confirming') return setState('confirming');
    setState('saving');
    doc.update(placeWords(song, syllables, taps));
    try {
      await doc.flush();
      navigate(songPath(song.id));
    } catch {
      setState('idle');
    }
  };
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      <HeaderBar back={{ href: songPath(song.id), label: 'Score' }} title={song.title} />
      {doc.saveError && <Message title="The words aren’t saved">{doc.saveError}</Message>}
      {state === 'confirming' && (
        <Message title="Replace the words this song has now?" action="Replace them" onAction={() => void save()}>
          You’ve placed {taps.length} of {syllables.length} syllables. The song will only have those.{' '}
          <button type="button" onClick={() => setState('idle')} className="btn-quiet px-2">
            Keep tapping
          </button>
        </Message>
      )}
      {tapping && syllables.length > 0 ? (
        <TapStep song={song} draft={draft} saving={state === 'saving'} onSave={() => void save()} onEditWords={() => setTapping(false)} />
      ) : (
        <PasteStep draft={draft} onDone={() => setTapping(true)} />
      )}
    </div>
  );
}
