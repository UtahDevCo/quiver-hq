"""Build the public song library from public domain MIDI.

    python tools/arrange_public_domain.py <catalog.json> <out-dir>

Guitar pieces keep the source's exact notes and only gain string and fret choices.
Songs keep the source's melody, words and harmony, set for one guitar in an open key.
Needs `mido`. The catalog records the license and source page for every song.
"""
import itertools
import json
import re
import sys
from pathlib import Path

import mido

TUNINGS = {
    "e-standard": ("E Standard", [40, 45, 50, 55, 59, 64]),
    "drop-d": ("Drop D", [38, 45, 50, 55, 59, 64]),
}
NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
MAJOR_KEYS = {"G": 0, "C": 0, "D": 0, "A": 2, "E": 3}
MINOR_KEYS = {"Am": 0, "Em": 0, "Dm": 1, "Bm": 3}
CHORDS = {"": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10)}
STEP = 16  # slices are measured in sixteenth notes
VALUES = [(16, 1, 0), (12, 2, 1), (8, 2, 0), (6, 4, 1), (4, 4, 0), (3, 8, 1), (2, 8, 0), (1, 16, 0)]
MAX_FRET = 14


def read_midi(path, snap=False):
    midi = mido.MidiFile(path)
    unit = midi.ticks_per_beat / 4
    meter, tempo, tracks = None, None, []
    for track in midi.tracks:
        clock, open_notes, notes, words = 0, {}, [], []
        for event in track:
            clock += event.time
            at = round(clock / unit * 4) / 4
            if event.type == "time_signature" and meter is None:
                meter = (event.numerator, event.denominator)
            elif event.type == "set_tempo" and at == 0:
                tempo = 60_000_000 / event.tempo
            elif event.type == "note_on" and event.velocity:
                open_notes.setdefault(event.note, []).append(at)
            elif event.type in ("note_off", "note_on") and open_notes.get(event.note):
                notes.append((open_notes[event.note].pop(0), at, event.note))
            elif event.type == "lyrics" or (event.type == "text" and clock > 0):
                words.append((at, event.text, event.type))
        if notes or words:
            tracks.append((sorted(notes), words))
    if snap:
        tracks = [([(round(a), max(round(b), round(a) + 1), p) for a, b, p in notes], words) for notes, words in tracks]
    for notes, _ in tracks:
        if any(start != int(start) for start, _, _ in notes):
            raise ValueError(f"{path}: rhythm is finer than sixteenths or uses tuplets")
    return meter, tempo, tracks


def karaoke_words(words):
    """abc2midi marks a new word with a leading space or slash."""
    texts = [(at, text) for at, text, kind in words if kind == "text" and not text.startswith("@")]
    out = []
    for i, (at, text) in enumerate(texts):
        clean = re.sub(r"^\d+\.\s*", "", text.replace("\\", " ").strip(" /~")).strip()
        if not clean or clean in ("time signature", "default length", "key signature"):
            continue
        following = next((t.replace("\\", " ") for _, t in texts[i + 1:] if t.strip(" /\\")), " ")
        out.append((at, clean if following[0] in " /" else clean + "-"))
    return out


def lilypond_words(words, source):
    """LilyPond MIDI drops hyphens, so take them from the source file."""
    hyphenated = re.findall(r"([^\s{}\\]+)\s+--", source)
    joined = {re.sub(r'["\u201c\u201d]', "", w) for w in hyphenated}
    whole = {re.sub(r'["\u201c\u201d]', "", w) for w in re.findall(r"(?<!-)\s([^\s{}\\]+)(?=\s+(?!--)[^\s])", source)}
    out = []
    for at, text, _ in words:
        text = text.strip()
        if text:
            out.append((at, text + "-" if text in joined and text not in whole else text))
    return out


def frettings(pitches, strings):
    """Every way to play these pitches at once within a four-fret reach."""
    options = []
    for pitch in pitches:
        spots = [(6 - i, pitch - s) for i, s in enumerate(strings) if 0 <= pitch - s <= MAX_FRET]
        options.append(spots)
    for combo in itertools.product(*options):
        if len({s for s, _ in combo}) != len(combo):
            continue
        fretted = [f for _, f in combo if f]
        if fretted and max(fretted) - min(fretted) > 4:
            continue
        # A barre covers equal lowest frets; otherwise four fingers is the limit.
        lowest = min(fretted, default=0)
        fingers = sum(f > lowest for f in fretted) + (1 if fretted else 0)
        if fingers <= 4:
            yield combo


def assign_strings(slices, strings):
    """Pick one fretting per slice so the hand moves as little as possible."""
    beams = [(0.0, None, None, [])]
    for pitches, _, _ in slices:
        if not pitches:
            beams = [(c, p, None, path + [()]) for c, p, _, path in beams]
            continue
        choices = list(frettings(pitches, strings))
        if not choices:
            return None
        grown = []
        for cost, position, last, path in beams:
            for combo in choices:
                fretted = [f for _, f in combo if f]
                here = min(fretted) if fretted else position
                step = sum(f * 0.12 for f in fretted) + (max(fretted) - min(fretted) if fretted else 0) * 0.3
                if position is not None and here is not None:
                    step += abs(here - position) * 0.8
                if last and fretted:
                    reach = fretted + [f for _, f in last if f]
                    step += max(0, max(reach) - min(reach) - 4) * 1.5
                grown.append((cost + step, here, combo, path + [combo]))
        grown.sort(key=lambda g: g[0])
        beams = grown[:60]
    return beams[0][3]


def split_length(length):
    out = []
    while length:
        size, value, dotted = next(v for v in VALUES if v[0] <= length)
        out.append((value, bool(dotted)))
        length -= size
    return out


def find_chords(voices, beat, total, final_bass):
    """Label each beat with the triad or seventh that best explains the sounding notes."""
    windows = []
    for start in range(0, total, beat):
        weight = [0.0] * 12
        sounding = []
        for a, b, p in voices:
            overlap = min(b, start + beat) - max(a, start)
            if overlap > 0:
                weight[p % 12] += overlap * (1.5 if a <= start else 1)
                sounding.append(p)
        if sounding:
            weight[min(sounding) % 12] += beat * 0.8
        windows.append(weight)
    labels = [(r, k) for r in range(12) for k in CHORDS]

    def fit(weight, label):
        root, kind = label
        tones = {(root + i) % 12 for i in CHORDS[kind]}
        inside = sum(w for pc, w in enumerate(weight) if pc in tones)
        outside = sum(w for pc, w in enumerate(weight) if pc not in tones)
        return inside - 1.4 * outside + 0.6 * weight[root] - (0.9 * beat / 4 if kind == "7" else 0)

    best = {label: (0.0, []) for label in labels}
    for weight in windows:
        leader = max(best.values(), key=lambda v: v[0])
        step = {}
        for label in labels:
            stay, move = best[label], (leader[0] - beat * 0.7, leader[1])
            base = stay if stay[0] >= move[0] else move
            step[label] = (base[0] + fit(weight, label), base[1] + [label])
        best = step
    return max(best.values(), key=lambda v: v[0])[1]


def chord_name(label):
    return NAMES[label[0]] + label[1]


def set_song(meter, tracks, pickup, words, tonic=None):
    """Melody on top, chord roots in the bass, chord tones filling the held notes."""
    bar = meter[0] * STEP // meter[1]
    compound = meter[1] == 8
    beat = 6 if compound else 4
    fill = 2 if compound else 4
    lead = (bar - pickup) % bar if pickup else 0

    starts = {at for at, _ in words}
    melody_track = max((n for n, _ in tracks if n), key=lambda n: (len(starts & {s for s, _, _ in n}), max(p for _, _, p in n)))
    shift_all = lambda notes: [(int(a) + lead, int(round(b)) + lead, p) for a, b, p in notes]
    melody = {}
    for a, b, p in shift_all(melody_track):
        if a not in melody or p > melody[a][1]:
            melody[a] = (max(b, a + 1), p)
    voices = [n for notes, _ in tracks for n in shift_all(notes)]
    total = -(-max(b for _, b, _ in voices) // bar) * bar

    final_bass = min(voices, key=lambda n: (-n[1], n[2]))[2] % 12
    if tonic is not None:
        final_bass = tonic
    chords = find_chords(voices, beat, total, final_bass)
    minor = chords[-1][1] == "m" if chords else False
    tail = [c for c in chords if c[0] == final_bass]
    minor = bool(tail) and tail[-1][1] == "m"
    pitches = [p for _, p in melody.values()]
    best = None
    for name, extra in (MINOR_KEYS if minor else MAJOR_KEYS).items():
        base = (NAMES.index(name.rstrip("m")) - final_bass) % 12
        for shift in (base - 24, base - 12, base):
            low, high = min(pitches) + shift, max(pitches) + shift
            cost = extra + 2 * max(0, high - 69) + 2 * max(0, 55 - low) + max(0, high - 72) * 4
            if best is None or cost < best[0]:
                best = (cost, shift, name)
    _, shift, key = best

    onsets = set(melody) | set(range(0, total, fill))
    slices, held_until, turn = [], 0, 0
    ordered = sorted(onsets)
    for i, at in enumerate(ordered):
        end = min(ordered[i + 1] if i + 1 < len(ordered) else total, total)
        for stop in [e for e in range(at - at % bar + bar, end, bar)]:
            end = min(end, stop)
        label = chords[min(at // beat, len(chords) - 1)]
        root = (label[0] + shift) % 12
        changed = at % beat == 0 and (at == 0 or chords[at // beat - 1] != label)
        strong = at % bar == 0 or (meter == (4, 4) and at % 8 == 0) or (compound and at % 6 == 0)
        notes, rings = [], []
        before_song = at < lead or not any(s <= at for s in melody)
        if at in melody:
            until, pitch = melody[at]
            notes.append(pitch + shift)
            rings.append(until > end)
            held_until = until
        elif before_song:
            slices.append(([], end - at, [], at, None))
            continue
        ceiling = notes[0] if notes else 60
        if strong or changed:
            bass = next(p for p in range(40, 52) if p % 12 == root)
            if bass < ceiling - 2:
                notes.append(bass)
                rings.append(True)
                turn = 0
        elif at not in melody:
            tones = [p for p in range(50, 62) if (p - root) % 12 in CHORDS[label[1]][:3]]
            tones = [p for p in tones if p < ceiling] or tones[:1]
            notes.append(tones[turn % len(tones)])
            rings.append(True)
            turn += 1
        slices.append((notes, end - at, rings, at, chord_name((root, label[1])) if changed or at == lead else None))
    return bar, key, slices, {at + lead: text for at, text in words}


def set_piece(meter, tracks, pickup, transpose):
    bar = meter[0] * STEP // meter[1]
    lead = (bar - pickup) % bar if pickup else 0
    notes = [(int(a) + lead, int(round(b)) + lead, p + transpose) for t, _ in tracks for a, b, p in t]
    total = -(-max(b for _, b, _ in notes) // bar) * bar
    onsets = sorted({a for a, _, _ in notes} | {0} | set(range(0, total, bar)))
    slices = []
    for i, at in enumerate(onsets):
        end = onsets[i + 1] if i + 1 < len(onsets) else total
        sounding = {p: b for a, b, p in notes if a == at}
        order = sorted(sounding, reverse=True)
        slices.append((order, end - at, [sounding[p] > end + 1 for p in order], at, None))
    return bar, slices


def build(entry, root):
    meter, tempo, tracks = read_midi(root / entry["midi"], entry.get("snap", False))
    pickup = entry.get("pickup", 0)
    lyrics, key = {}, entry.get("key")
    if entry["kind"] == "song":
        words = next((w for _, w in tracks if len(karaoke_words(w)) > 8), None)
        if words:
            words = karaoke_words(words)
        else:
            raw = next(w for _, w in tracks if sum(k == "lyrics" for *_, k in w) > 8)
            words = lilypond_words(raw, (root / entry["ly"]).read_text(errors="replace"))
        bar, key, slices, lyrics = set_song(meter, tracks, pickup, words, entry.get("tonic"))
    else:
        bar, slices = set_piece(meter, tracks, pickup, entry.get("transpose", 0))

    lowest = min(p for s in slices for p in s[0])
    tuning_id = "drop-d" if lowest < 40 else "e-standard"
    tuning_name, strings = TUNINGS[tuning_id]
    shapes = assign_strings([(s[0], s[1], s[2]) for s in slices], strings)
    if shapes is None:
        bad = next(s for s in slices if s[0] and not list(frettings(s[0], strings)))
        raise ValueError(f"{entry['id']}: no playable shape for {bad[0]} in bar {bad[3] // bar + 1}")

    measures = []
    for (pitches, length, rings, at, chord), shape in zip(slices, shapes):
        index = at // bar
        while len(measures) <= index:
            measures.append({"index": len(measures), "beats": []})
        for i, (value, dotted) in enumerate(split_length(length)):
            beat = {"duration": value, "notes": []}
            if dotted:
                beat["dotted"] = True
            if i == 0:
                if chord:
                    beat["chord"] = chord
                if at in lyrics:
                    beat["lyric"] = lyrics[at]
                for (string, fret), ring in zip(shape, rings):
                    note = {"string": string, "fret": fret}
                    if ring:
                        note["technique"] = "lr"
                    beat["notes"].append(note)
            measures[index]["beats"].append(beat)
    while not any(b["notes"] for b in measures[0]["beats"]):
        measures.pop(0)
    current = None
    for index, measure in enumerate(measures):
        measure["index"] = index
        current = next((b["chord"] for b in measure["beats"] if "chord" in b), current)
        if current:
            measure["chord"] = current

    placed = sum("lyric" in b for m in measures for b in m["beats"])
    if len(lyrics) - placed > 0:
        raise ValueError(f"{entry['id']}: {len(lyrics) - placed} words fell off the grid")
    return {
        "id": entry["id"], "title": entry["title"], "artist": entry["artist"],
        "arranger": entry.get("arranger", ""), "rights": entry["rights"],
        "tempo": entry.get("tempo") or round(tempo or 90),
        "timeSignature": {"numerator": meter[0], "denominator": meter[1]},
        "keySignature": key, "tuning": {"id": tuning_id, "name": tuning_name, "strings": strings},
        "capo": 0, "syncPoints": [], "voicingOverrides": {},
        "sections": [{"id": "main", "name": "Verse" if lyrics else "", "measures": measures}],
        "createdAt": "2026-12-23T00:00:00Z", "updatedAt": "2026-12-23T00:00:00Z",
    }


def main():
    catalog, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for entry in json.loads(catalog.read_text()):
        song = build(entry, catalog.parent)
        (out / f"{song['id']}.json").write_text(json.dumps(song, ensure_ascii=False, separators=(",", ":")) + "\n")
        bars = song["sections"][0]["measures"]
        words = " ".join(b["lyric"] for m in bars for b in m["beats"] if "lyric" in b)
        print(f"{song['id']}: {len(bars)} bars, {song['keySignature']}, {song['tempo']} bpm, chords",
              " ".join(dict.fromkeys(b["chord"] for m in bars for b in m["beats"] if "chord" in b))[:60], "|", words[:90])


if __name__ == "__main__":
    main()
