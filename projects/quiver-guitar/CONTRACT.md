# Quiver Guitar API and schema contract

This document defines the exact data structures, file paths, and REST API endpoints shared across the Go backend, `packages/music-core`, and the React 19 UI.

## 1. Canonical Song JSON (`SongAST`)

```json
{
  "id": "amazing-grace",
  "title": "Amazing Grace",
  "artist": "John Newton",
  "arranger": "Set for guitar by Quiver",
  "tempo": 100,
  "timeSignature": { "numerator": 4, "denominator": 4 },
  "keySignature": "C",
  "tuning": {
    "id": "e-standard",
    "name": "E Standard",
    "strings": [40, 45, 50, 55, 59, 64]
  },
  "capo": 0,
  "localAudioFile": "",
  "syncPoints": [
    { "barIndex": 0, "beatOffset": 0, "timeMs": 0 }
  ],
  "voicingOverrides": {},
  "sections": [
    {
      "id": "intro",
      "name": "Intro",
      "measures": [
        {
          "index": 0,
          "chord": "G",
          "strumPattern": "D . D . D . D .",
          "lyrics": [
            { "beatOffset": 0, "text": "" }
          ],
          "beats": [
            {
              "duration": 4,
              "dotted": false,
              "chord": "G",
              "lyric": "",
              "strum": "D",
              "notes": [
                { "string": 6, "fret": 3, "finger": 3 },
                { "string": 4, "fret": 0 },
                { "string": 3, "fret": 0 },
                { "string": 2, "fret": 0 },
                { "string": 1, "fret": 0 }
              ]
            }
          ]
        }
      ]
    }
  ],
  "createdAt": "2026-12-20T00:00:00Z",
  "updatedAt": "2026-12-20T00:00:00Z"
}
```

### String & Pitch Conventions
- `tuning.strings`: 6 MIDI note numbers ordered **String 6 (low E) to String 1 (high E)**:
  - E Standard: `[40, 45, 50, 55, 59, 64]` (E2, A2, D3, G3, B3, E4)
  - Eb Standard: `[39, 44, 49, 54, 58, 63]` (Eb2, Ab2, Db3, Gb3, Bb3, Eb4)
  - Drop D: `[38, 45, 50, 55, 59, 64]`
  - Drop Db: `[37, 44, 49, 54, 58, 63]`
  - DADGAD: `[38, 45, 50, 55, 57, 62]`
  - Open G: `[38, 43, 50, 55, 59, 62]`
  - Open D: `[38, 45, 50, 54, 57, 62]`
- `note.string`: 1-indexed guitar string (`1` = highest/thinnest string E4, `6` = lowest/thickest string E2).
- `note.fret`: fret number relative to capo (`0` = open string at capo). `-1` or omitted = not played.
- Concert MIDI pitch checksum: `midi = tuning.strings[6 - note.string] + capo + note.fret`.
- `beat.duration`: alphaTex duration denominator: `1` (whole), `2` (half), `4` (quarter), `8` (eighth), `16` (sixteenth).
- `beat.chord`: written (capo-relative) chord symbol (e.g., `"G"`, `"F#m"`, `"Bm7"`, `"C#m7"`, `"A/E"`, `"G/B"`, `"D/E"`).
- `voicingOverrides`: map of `chordSymbol` (or `"sectionId:chordSymbol"` or `"measureIndex:beatIndex"`) -> `Voicing` object (`{ name, chord, frets: [s6..s1], fingers: [s6..s1], baseFret, barre? }`).

## 2. Guitar Profile (`GuitarProfile`)
```json
{
  "id": "default",
  "name": "My Acoustic (Eb Standard)",
  "tuningId": "eb-standard",
  "tuningName": "Eb Standard",
  "strings": [39, 44, 49, 54, 58, 63],
  "defaultCapoMode": "compensate"
}
```

## 3. Semantic Annotation & Measure Patch Models
- `Annotation`: `{ id, songId, layer: "author"|"personal"|"comment", anchor: { sectionId, barIndex, beatOffset, stringIndex?, lyricTokenIndex? }, body, drillConfig?, createdAt }`
- `MeasurePatch`: `{ id, songId, barStart, barEnd, author, summary, beforeJson, afterJson, status: "pending"|"applied"|"declined", createdAt }`

## 4. Go REST API Endpoints (served on `:8080` by default)
- `GET /api/health` -> `{ "status": "ok", "mode": "local", "version": "0.1.0" }`
- `GET /api/songs?q=<search>` -> `SongSummary[]` (`{ id, title, artist, arranger, tempo, keySignature, tuningName, capo, updatedAt }`)
- `POST /api/songs` -> creates/imports a song from JSON (`Content-Type: application/json`), `.musicxml`/`.xml`, or `.gp` multipart upload; returns `201 Created` with full `SongAST`.
- `GET /api/songs/{id}` -> full `SongAST` JSON
- `PUT /api/songs/{id}` -> updates `SongAST` JSON + FTS5 index; returns updated `SongAST`
- `DELETE /api/songs/{id}` -> `204 No Content`
- `GET /api/profile` -> `GuitarProfile`
- `PUT /api/profile` -> updates and returns `GuitarProfile`
- `GET /api/voicings?chord=<symbol>&tuning=<id>` -> `Voicing[]`
- `POST /api/voicings` -> saves custom/imported voicing (validates MIDI checksum); returns `201 Created`
- `GET /api/songs/{id}/annotations` -> `Annotation[]`
- `POST /api/songs/{id}/annotations` -> creates `Annotation`
- `DELETE /api/songs/{id}/annotations/{annId}` -> `204 No Content`
- `GET /api/songs/{id}/patches` -> `MeasurePatch[]`
- `POST /api/songs/{id}/patches` -> creates `MeasurePatch`
- `PUT /api/songs/{id}/patches/{patchId}` -> updates a patch's status
- `POST /api/media/upload` -> multipart `file` upload (`.mp3`, `.wav`, `.m4a`, `.ogg`), returns `{ filename, url }`
- `GET /api/media/{filename}` -> streams audio with HTTP Range support (`http.ServeContent`)
- `GET /api/songs/{id}/source-info`, `GET /api/songs/{id}/source` -> the original PDF, for its owner only
- `PUT /api/songs/{id}/source` -> attaches a PDF (multipart `file`), returns the updated `SongAST`
- `DELETE /api/songs/{id}/source` -> removes the original, returns the updated `SongAST`
- `POST /api/songs/{id}/transcribe?async=1`, `GET /api/songs/{id}/transcribe/progress?wait=1` -> starts and follows a transcription
- `GET /api/songs/{id}/transcriptions` -> past runs, without the notes they produced
- `POST /api/songs/{id}/agent` -> suggests a change to a range of bars
- `POST /api/songbooks/upload`, `PUT /api/songbooks/{id}/toc`, `POST /api/songbooks/{id}/split` -> songbook import
- `POST /api/shares`, `GET /api/songs/{id}/shares`, `DELETE /api/shares/{token}` -> creates, lists and turns off links
- `GET /api/shares/{token}` -> the shared song. Public.

## 5. Who can see what (`--mode=saas`)
- No token: `GET /api/songs`, `GET /api/songs/{id}` and `GET /api/voicings` work, for the public domain songs only. Everything else returns `401 {"code":"sign_in_required"}`.
- With a Firebase ID token: requests go to a private vault for that account, which starts with the public domain songs.
- A share carries the notes, chords and words. The server strips `source`, `sourceDocument` and the recording, so the original page never leaves its owner's account.
