import { useMemo, useState } from 'react';
import {
  getKeyHarmonyExplorer,
  getShapeKey,
  MAJOR_KEYS,
  MINOR_KEY_ROOTS,
  parseKeySignature,
  type GuitarTuning,
  type KeyMode,
  type SongAST,
} from '@music-core';
import { previewVoicingStrum } from '@/audio/strumSynth.ts';
import { capoLabel, pretty, tuningLabel } from '@/lib/music-text.ts';
import { songPath } from '@/lib/router.ts';
import { useSession } from '@/state/session.tsx';
import { useCapo } from '@/state/use-capo.ts';
import { ChordDiagram } from '@/ui/chord-diagram.tsx';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { borrowedCards, inKeyCards, nextCards, shapeInRegion, slashCards, type ChordCardData, type Region } from './chords/chord-data.ts';
import { ProgressionBar } from './chords/progression-bar.tsx';
import { useProgression } from './chords/use-progression.ts';

type Tab = 'key' | 'slash' | 'borrowed' | 'after' | 'progressions';

const REGIONS: Array<{ id: Region; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'mid', label: 'Mid' },
  { id: 'high', label: 'High' },
];
const pill = (on: boolean) => `min-h-12 shrink-0 ${on ? 'bg-navy text-white' : ''}`;

export function ChordFinderScreen({ song }: { song: SongAST }) {
  const { tuning } = useSession();
  const [capo] = useCapo(song);
  const [key, setKey] = useState(() => parseKeySignature(getShapeKey(song)));
  const [region, setRegion] = useState<Region>('all');
  const [tab, setTab] = useState<Tab>('key');
  const progression = useProgression(tuning, capo);
  const explorer = useMemo(() => getKeyHarmonyExplorer(key.root, key.mode, tuning), [key, tuning]);
  const [picked, setPicked] = useState<string | null>(null);
  const home = explorer.diatonic[0].chord;
  const from = picked ?? home;

  const cards = useMemo<Record<Exclude<Tab, 'progressions'>, ChordCardData[]>>(
    () => ({
      key: inKeyCards(explorer),
      slash: slashCards(explorer),
      borrowed: borrowedCards(explorer),
      after: nextCards(key.root, key.mode, from, tuning),
    }),
    [explorer, key, from, tuning],
  );
  const changeKey = (root: string, mode: KeyMode) => {
    setKey({ root, mode });
    setPicked(null);
  };
  const roots: readonly string[] = key.mode === 'major' ? MAJOR_KEYS : MINOR_KEY_ROOTS;
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'key', label: 'In this key', count: cards.key.length },
    { id: 'slash', label: 'Slash chords', count: cards.slash.length },
    { id: 'borrowed', label: 'Borrowed', count: cards.borrowed.length },
    { id: 'after', label: `After ${pretty(from)}` },
    { id: 'progressions', label: 'Progressions', count: explorer.curatedProgressions.length },
  ];
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <HeaderBar back={{ href: songPath(song.id), label: song.title }} title="Chord finder">
        <span className="max-sm:hidden">
          Shapes for {tuningLabel(tuning)}, {capoLabel(capo)}
        </span>
      </HeaderBar>
      <section aria-label="Key" className="flex min-h-[60px] shrink-0 items-center overflow-x-auto bg-blue px-3 no-scrollbar sm:flex-wrap">
        {(['major', 'minor'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={key.mode === mode}
            onClick={() => key.mode !== mode && changeKey(mode === 'major' ? 'C' : 'A', mode)}
            className={`px-3.5 font-extrabold ${pill(key.mode === mode)}`}
          >
            {mode === 'major' ? 'Major' : 'Minor'}
          </button>
        ))}
        <span className="w-3.5 shrink-0" />
        {roots.map((root) => (
          <button
            key={root}
            type="button"
            aria-pressed={key.root === root}
            onClick={() => changeKey(root, key.mode)}
            className={`min-w-12 text-[19px] font-extrabold ${pill(key.root === root)}`}
          >
            {pretty(root)}
          </button>
        ))}
        <span className="min-w-4 flex-1" />
        <span className="px-2">Neck</span>
        {REGIONS.map((r) => (
          <button key={r.id} type="button" aria-pressed={region === r.id} onClick={() => setRegion(r.id)} className={`px-3.5 font-bold ${pill(region === r.id)}`}>
            {r.label}
          </button>
        ))}
      </section>
      <div role="group" aria-label="Kinds of chord" className="flex shrink-0 gap-7 overflow-x-auto border-b-2 border-navy px-6 no-scrollbar max-sm:gap-5 max-sm:px-[18px]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-[58px] shrink-0 border-b-6 pt-1.5 text-[18px] font-extrabold ${tab === t.id ? 'border-red' : 'border-transparent'}`}
          >
            {t.label} {t.count !== undefined && <span className="font-medium">{t.count}</span>}
          </button>
        ))}
      </div>
      <main className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'progressions' ? (
          explorer.curatedProgressions.map((p) => (
            <div key={p.id} className="mx-6 flex min-h-[76px] flex-wrap items-center gap-x-6 gap-y-1 border-b border-line py-2 max-sm:mx-[18px]">
              <span className="w-[230px] font-semibold max-sm:w-full">{p.name}</span>
              <b className="flex min-w-0 flex-1 flex-wrap gap-x-4 text-[26px] font-black">
                {p.chords.map((c, i) => (
                  <span key={i}>{pretty(c.chord)}</span>
                ))}
              </b>
              <button
                type="button"
                onClick={() =>
                  progression.setSteps(
                    p.chords.flatMap((c) => {
                      const { voicing } = shapeInRegion(c.chord, tuning, region);
                      return voicing ? [{ id: crypto.randomUUID(), chord: c.chord, voicing }] : [];
                    }),
                  )
                }
                className="btn-second min-h-12"
              >
                Use this
              </button>
            </div>
          ))
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(178px,1fr))] max-sm:grid-cols-2">
            {cards[tab].map((card) => (
              <ChordCard
                key={`${tab}:${card.chord}`}
                card={card}
                tuning={tuning}
                region={region}
                selected={tab === 'key' && picked === card.chord}
                onPlay={(voicing) => {
                  previewVoicingStrum(voicing, tuning.strings, capo);
                  if (tab === 'key') setPicked(card.chord);
                }}
                onAdd={progression.add}
              />
            ))}
          </div>
        )}
      </main>
      <ProgressionBar progression={progression} root={key.root} mode={key.mode} tuning={tuning} capo={capo} />
    </div>
  );
}

interface ChordCardProps {
  card: ChordCardData;
  tuning: GuitarTuning;
  region: Region;
  selected: boolean;
  onPlay: (voicing: NonNullable<ReturnType<typeof shapeInRegion>['voicing']>) => void;
  onAdd: (chord: string, voicing: NonNullable<ReturnType<typeof shapeInRegion>['voicing']>) => void;
}

function ChordCard({ card, tuning, region, selected, onPlay, onAdd }: ChordCardProps) {
  const [chord, setChord] = useState(card.chord);
  const { voicing, nearest } = useMemo(() => shapeInRegion(chord, tuning, region), [chord, tuning, region]);
  const kind = (on: boolean) => (on ? (selected ? 'bg-white text-navy' : 'bg-navy text-white') : '');
  return (
    <div className={`-mr-px flex flex-col border-r border-b border-line p-[18px] max-sm:p-3 ${selected ? 'bg-navy text-white' : ''}`}>
      <button type="button" aria-label={`Play ${pretty(chord)}`} disabled={!voicing} onClick={() => voicing && onPlay(voicing)} className="text-left">
        <b className="block text-[36px] leading-[1.1] font-black tracking-[-0.02em] [font-stretch:105%]">{pretty(chord)}</b>
        <span className="mt-1 mb-2.5 block min-h-[42px] text-base leading-tight">{card.sub}</span>
        {voicing ? (
          <ChordDiagram frets={voicing.frets} selected={selected} accent size={124} />
        ) : (
          <span className="block leading-snug">No shape for this tuning.</span>
        )}
      </button>
      {nearest && <span className="mt-1 text-support leading-snug">Nearest shape. None sits in that part of the neck.</span>}
      {card.kinds && card.kinds.length > 1 && (
        <div role="group" aria-label={`Kinds of ${card.chord}`} className="my-2.5 -ml-2 flex flex-wrap">
          {card.kinds.map((k) => (
            <button
              key={k.chord}
              type="button"
              aria-pressed={chord === k.chord}
              onClick={() => setChord(k.chord)}
              className={`min-h-11 min-w-11 px-2 font-bold ${kind(chord === k.chord)}`}
            >
              {pretty(k.label)}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        disabled={!voicing}
        onClick={() => voicing && onAdd(chord, voicing)}
        className={`mt-auto min-h-11 font-extrabold ${selected ? 'bg-white text-navy' : 'bg-blue text-navy'}`}
      >
        Add {pretty(chord)}
      </button>
    </div>
  );
}
