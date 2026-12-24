import { useEffect, useMemo, useState } from 'react';
import { deleteSingalong, listSingalongs, saveSingalong, type SingalongRecord } from '@/api/client.ts';
import { plural } from '@/lib/music-text.ts';
import { navigate, singalongPath } from '@/lib/router.ts';
import { useSession } from '@/state/session.tsx';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { Link } from '@/ui/link.tsx';
import { Message } from '@/ui/message.tsx';
import { SingalongEditor, type Draft } from './singalongs/singalong-editor.tsx';

const linkTo = (code: string) => `${window.location.origin}${singalongPath(code)}`;

export function SingalongsScreen({ folderId }: { folderId: string | null }) {
  const { songs, library } = useSession();
  const [list, setList] = useState<SingalongRecord[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const known = useMemo(() => new Set((songs ?? []).map((s) => s.id)), [songs]);

  const refresh = () =>
    listSingalongs()
      .then((all) => setList(all ?? []))
      .catch((e: Error) => {
        setList([]);
        setError(e.message);
      });
  useEffect(() => void refresh(), []);

  const folder = library.folders.find((f) => f.id === folderId);
  useEffect(() => {
    if (!folder || !songs) return;
    setDraft({ title: folder.name, songIds: folder.songIds.filter((id) => known.has(id)) });
    navigate('/singalongs', { replace: true });
  }, [folder, songs, known]);

  const save = async (next: Draft) => {
    const saved = await saveSingalong(next);
    setDraft(null);
    setReady(saved.code);
    await refresh();
  };
  const turnOff = async (code: string) => {
    setError(null);
    try {
      await deleteSingalong(code);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (draft) return <SingalongEditor draft={draft} onSave={save} onCancel={() => setDraft(null)} />;
  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={{ href: '/', label: 'Songs' }} title="Singalongs" />
      <main className="w-full max-w-[1040px] px-8 py-6 max-sm:px-[18px]">
        <p className="mb-4 max-w-[60ch] text-[18px] leading-normal">
          Put songs behind one short link. Anyone with it gets the words and chords, with no account, and can save them for when there’s no signal.
        </p>
        <button type="button" onClick={() => setDraft({ title: '', songIds: [] })} className="btn-main mb-6">
          New singalong
        </button>
        {error && (
          <div className="mb-5 max-w-xl">
            <Message title="That didn’t work">{error}</Message>
          </div>
        )}
        {list === null && <p role="status">Loading</p>}
        {list && list.length > 0 && (
          <ul className="border-t-3 border-navy">
            {list.map((s) => (
              <SingalongRow
                key={s.code}
                singalong={s}
                isNew={ready === s.code}
                onEdit={() => setDraft({ code: s.code, title: s.title, songIds: s.songIds.filter((id) => known.has(id)) })}
                onTurnOff={() => void turnOff(s.code)}
              />
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

interface SingalongRowProps {
  singalong: SingalongRecord;
  isNew: boolean;
  onEdit: () => void;
  onTurnOff: () => void;
}

function SingalongRow({ singalong: s, isNew, onEdit, onTurnOff }: SingalongRowProps) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const url = linkTo(s.code);
  const share = async () => {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: s.title, url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  return (
    <li className={`border-b border-line py-3 ${isNew ? '-mx-4 bg-blue-hover px-4' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <div className="min-w-0 flex-1 basis-[260px]">
          <b className="block text-row leading-tight font-extrabold">{s.title}</b>
          <span className="leading-snug">{plural(s.songIds.length, 'song')}. </span>
          <Link href={singalongPath(s.code)} className="inline-flex min-h-11 items-center font-semibold break-all underline underline-offset-4">
            {url.replace(/^https?:\/\/(www\.)?/, '')}
          </Link>
        </div>
        <button type="button" onClick={() => void share()} className="btn-second">
          {copied ? 'Link copied' : 'Share link'}
        </button>
        <button type="button" onClick={onEdit} className="btn-quiet">
          Edit
        </button>
        <button type="button" onClick={() => (confirming ? onTurnOff() : setConfirming(true))} onBlur={() => setConfirming(false)} className={`btn-quiet ${confirming ? 'text-red' : ''}`}>
          {confirming ? 'Turn off for good' : 'Turn off'}
        </button>
      </div>
      {confirming && <p className="mt-1 leading-snug">The link stops working. People who saved it keep their copy until it runs out.</p>}
    </li>
  );
}
