import { useRef, useState } from 'react';
import type { SongAST } from '@music-core';
import { plural } from '@/lib/music-text.ts';
import { Message } from '@/ui/message.tsx';
import type { BackingTrack } from '../use-backing-track.ts';

interface BackingPanelProps {
  song: SongAST;
  track: BackingTrack;
  update: (next: SongAST) => void;
}

function shiftSentence(shift: number): string {
  if (shift === 0) return 'Already matches your guitar.';
  return `Shifted ${plural(Math.abs(shift), 'half step')} ${shift < 0 ? 'down' : 'up'} to match your guitar.`;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${(safe - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

function parseTime(text: string): number | null {
  const match = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(text);
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2]) : null;
}

export function youtubeId(text: string): string {
  const match = /(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/.exec(text);
  return match?.[1] ?? (/^[\w-]{11}$/.test(text.trim()) ? text.trim() : '');
}

export function BackingPanel({ song, track, update }: BackingPanelProps) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      {track.file ? (
        <>
          <div className="bg-white p-4">
            <b className="block truncate text-[19px] font-extrabold">{track.file.replace(/^[\da-f-]{8,}[-_]/i, '')}</b>
            <p className="leading-snug">{track.busy === 'loading' ? 'Loading' : shiftSentence(track.shift)}</p>
            <label className="mt-3 block font-semibold">
              Volume
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={track.volume}
                onChange={(e) => track.setVolume(Number(e.target.value))}
                className="on-blue h-11 w-full"
              />
            </label>
            <StartField key={track.startSec} startSec={track.startSec} onChange={track.setStart} />
            <button type="button" disabled={!track.loaded || track.busy !== null} onClick={() => void track.match()} className="btn-quiet mt-2">
              {track.busy === 'matching' ? 'Matching' : track.matched ? 'Match every bar again' : 'Match every bar to the recording'}
            </button>
          </div>
          <button type="button" onClick={track.remove} className="btn-second mt-4 w-full">
            Remove track
          </button>
        </>
      ) : (
        <button type="button" disabled={track.busy !== null} onClick={() => picker.current?.click()} className="btn-second w-full">
          {track.busy ? 'Uploading' : 'Choose an audio file'}
        </button>
      )}
      <input
        ref={picker}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (picked) void track.add(picked);
        }}
      />
      {track.error && (
        <div className="mt-4">
          <Message title="That recording didn’t work">{track.error}</Message>
        </div>
      )}
      <Video song={song} update={update} />
    </>
  );
}

function StartField({ startSec, onChange }: { startSec: number; onChange: (sec: number) => void }) {
  const [text, setText] = useState(formatTime(startSec));
  const save = () => {
    const sec = parseTime(text);
    if (sec === null) setText(formatTime(startSec));
    else if (Math.abs(sec - startSec) > 0.04) onChange(sec);
  };
  return (
    <label className="mt-2 flex items-center justify-between gap-3 font-semibold">
      Bar 1 starts at
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
        className="field w-24 tabular-nums"
      />
    </label>
  );
}

function Video({ song, update }: { song: SongAST; update: (next: SongAST) => void }) {
  const [text, setText] = useState('');
  const id = song.youtubeVideoId;
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-row font-black">YouTube video</h3>
      {id ? (
        <>
          <iframe
            title="YouTube video"
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`}
            allow="encrypted-media; picture-in-picture"
            className="aspect-video w-full border-0"
          />
          <button type="button" onClick={() => update({ ...song, youtubeVideoId: undefined })} className="btn-quiet">
            Remove video
          </button>
        </>
      ) : (
        <form
          className="flex"
          onSubmit={(e) => {
            e.preventDefault();
            const next = youtubeId(text);
            if (next) update({ ...song, youtubeVideoId: next });
          }}
        >
          <input aria-label="YouTube link" placeholder="Paste a link" value={text} onChange={(e) => setText(e.target.value)} className="field min-w-0 flex-1" />
          <button type="submit" disabled={!youtubeId(text)} className="bg-navy px-4 font-extrabold text-white">
            Add
          </button>
        </form>
      )}
    </section>
  );
}
