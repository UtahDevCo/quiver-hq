import { compileSongToAlphaTex, exportSongToMusicXML, sanitizeSongForShare, type GuitarTuning, type SongAST } from '@music-core';

interface ExportPanelProps {
  song: SongAST;
  tuning: GuitarTuning;
}

function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportPanel({ song, tuning }: ExportPanelProps) {
  const name = song.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'song';
  const formats = [
    {
      label: 'MusicXML',
      hint: 'For MuseScore, Sibelius, Finale and Guitar Pro.',
      run: () => save(`${name}.musicxml`, exportSongToMusicXML(song), 'application/vnd.recordare.musicxml+xml'),
    },
    {
      label: 'alphaTex',
      hint: 'Plain text tab for alphaTab.',
      run: () =>
        save(
          `${name}.alphatex`,
          compileSongToAlphaTex(song, { stage: 1, displayCapo: song.capo, physicalTuning: tuning }),
          'text/plain',
        ),
    },
    {
      label: 'JSON',
      hint: 'To bring it back into Quiver.',
      run: () => save(`${name}.json`, JSON.stringify(sanitizeSongForShare(song), null, 2), 'application/json'),
    },
  ];
  return (
    <>
      {formats.map((f) => (
        <button key={f.label} type="button" onClick={f.run} className="flex min-h-[68px] w-full flex-col justify-center border-t-2 border-navy py-2 text-left">
          <b className="text-[19px] font-extrabold">{f.label}</b>
          <span className="leading-snug">{f.hint}</span>
        </button>
      ))}
    </>
  );
}
