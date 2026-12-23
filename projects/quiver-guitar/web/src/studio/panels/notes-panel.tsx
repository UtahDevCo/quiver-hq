import { useEffect, useRef, useState } from 'react';
import type { Annotation, SongAST } from '@music-core';
import { createAnnotation, deleteAnnotation, listAnnotations } from '@/api/client.ts';
import { flattenBeats } from '@/lib/song-shape.ts';
import { Message } from '@/ui/message.tsx';

interface NotesPanelProps {
  song: SongAST;
  bar: number;
  onSeek: (bar: number) => void;
}

const SAVE_DELAY_MS = 800;

export function NotesPanel({ song, bar, onSeek }: NotesPanelProps) {
  const [notes, setNotes] = useState<Annotation[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAnnotations(song.id)
      .then((all) => setNotes((all ?? []).filter((a) => a.body.trim())))
      .catch((e: Error) => setError(e.message));
  }, [song.id]);

  if (error) return <Message title="Your notes didn’t load">{error}</Message>;
  if (!notes) return <p>Loading</p>;
  const others = notes.filter((n) => n.anchor.barIndex !== bar).sort((a, b) => a.anchor.barIndex - b.anchor.barIndex);
  return (
    <>
      <BarNote key={bar} song={song} bar={bar} saved={notes.filter((n) => n.anchor.barIndex === bar)} onSaved={setNotes} />
      {others.map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={() => onSeek(n.anchor.barIndex)}
          className="block w-full border-t-2 border-navy py-2.5 text-left first-of-type:mt-4"
        >
          <b className="font-extrabold">Bar {n.anchor.barIndex + 1}</b>
          <span className="block leading-snug whitespace-pre-wrap">{n.body}</span>
        </button>
      ))}
    </>
  );
}

interface BarNoteProps {
  song: SongAST;
  bar: number;
  saved: Annotation[];
  onSaved: (update: (notes: Annotation[] | null) => Annotation[]) => void;
}

function BarNote({ song, bar, saved, onSaved }: BarNoteProps) {
  const [text, setText] = useState(() => saved.map((n) => n.body).join('\n'));
  const [status, setStatus] = useState<'idle' | 'saved' | 'failed'>('idle');
  const stored = useRef(saved);
  const pending = useRef<string | null>(null);
  const chain = useRef(Promise.resolve());

  const save = () => {
    chain.current = chain.current.then(async () => {
      const body = pending.current;
      if (body === null) return;
      pending.current = null;
      const old = stored.current;
      try {
        const sectionId = flattenBeats(song).find((b) => b.bar === bar)?.section.id ?? song.sections[0].id;
        const next = body.trim()
          ? [await createAnnotation(song.id, { layer: 'personal', anchor: { sectionId, barIndex: bar, beatOffset: 0 }, body: body.trim() })]
          : [];
        stored.current = next;
        onSaved((all) => [...(all ?? []).filter((n) => !old.some((o) => o.id === n.id)), ...next]);
        await Promise.all(old.map((n) => deleteAnnotation(song.id, n.id)));
        setStatus('saved');
      } catch {
        pending.current ??= body;
        setStatus('failed');
      }
    });
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (pending.current === null) return;
    const timer = setTimeout(() => saveRef.current(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => () => saveRef.current(), []);

  return (
    <>
      <textarea
        aria-label={`Notes for bar ${bar + 1}`}
        placeholder="Fingering, feel, anything to remember"
        value={text}
        onChange={(e) => {
          pending.current = e.target.value;
          setStatus('idle');
          setText(e.target.value);
        }}
        className="block h-44 w-full resize-y border-2 border-navy bg-white p-3 leading-normal"
      />
      <p role="status" className="mt-1.5 min-h-6">
        {status === 'saved' ? 'Saved' : status === 'failed' ? 'Not saved yet. We’ll try again when you type.' : ''}
      </p>
    </>
  );
}
