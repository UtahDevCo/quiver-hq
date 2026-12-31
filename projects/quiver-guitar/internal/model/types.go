package model

import (
	"errors"
	"fmt"
)

// StandardTunings maps tuning IDs to their 6 MIDI open-string pitches
// ordered from String 6 (lowest) to String 1 (highest).
var StandardTunings = map[string]GuitarTuning{
	"e-standard":  {ID: "e-standard", Name: "E Standard", Strings: []int{40, 45, 50, 55, 59, 64}},
	"eb-standard": {ID: "eb-standard", Name: "Eb Standard", Strings: []int{39, 44, 49, 54, 58, 63}},
	"d-standard":  {ID: "d-standard", Name: "D Standard", Strings: []int{38, 43, 48, 53, 57, 62}},
	"drop-d":      {ID: "drop-d", Name: "Drop D", Strings: []int{38, 45, 50, 55, 59, 64}},
	"drop-db":     {ID: "drop-db", Name: "Drop Db", Strings: []int{37, 44, 49, 54, 58, 63}},
	"dadgad":      {ID: "dadgad", Name: "DADGAD", Strings: []int{38, 45, 50, 55, 57, 62}},
	"open-g":      {ID: "open-g", Name: "Open G", Strings: []int{38, 43, 50, 55, 59, 62}},
	"open-d":      {ID: "open-d", Name: "Open D", Strings: []int{38, 45, 50, 54, 57, 62}},
}

// DefaultGuitarProfile returns the seeded default profile (Eb Standard).
func DefaultGuitarProfile() GuitarProfile {
	return GuitarProfile{
		ID:              "default",
		Name:            "My Acoustic (Eb Standard)",
		TuningID:        "eb-standard",
		TuningName:      "Eb Standard",
		Strings:         []int{39, 44, 49, 54, 58, 63},
		DefaultCapoMode: "compensate",
	}
}

// StandardGuitarProfile is what a new visitor to the hosted app starts with.
func StandardGuitarProfile() GuitarProfile {
	tuning := StandardTunings["e-standard"]
	return GuitarProfile{
		ID:              "default",
		Name:            "My guitar",
		TuningID:        tuning.ID,
		TuningName:      tuning.Name,
		Strings:         tuning.Strings,
		DefaultCapoMode: "compensate",
	}
}

type TimeSignature struct {
	Numerator   int `json:"numerator"`
	Denominator int `json:"denominator"`
}

type GuitarTuning struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Strings []int  `json:"strings"`
}

type SyncPoint struct {
	BarIndex   int     `json:"barIndex"`
	BeatOffset float64 `json:"beatOffset"`
	TimeMs     int64   `json:"timeMs"`
}

type LyricPoint struct {
	BeatOffset float64 `json:"beatOffset"`
	Text       string  `json:"text"`
}

type Note struct {
	String    int    `json:"string"`
	Fret      int    `json:"fret"`
	Finger    int    `json:"finger,omitempty"`
	MIDI      int    `json:"midi,omitempty"`
	Technique string `json:"technique,omitempty"`
}

type Beat struct {
	Duration int    `json:"duration"`
	Dotted   bool   `json:"dotted,omitempty"`
	Triplet  bool   `json:"triplet,omitempty"` // lasts two thirds as long
	Chord    string `json:"chord,omitempty"`
	Lyric    string `json:"lyric,omitempty"`
	// Verses holds the words sung here the second time through, the third, and so on.
	Verses []string `json:"verses,omitempty"`
	// LineStarts lists the times through (0 is Lyric) in which a line of the words begins here.
	LineStarts []int  `json:"lineStarts,omitempty"`
	Strum      string `json:"strum,omitempty"`
	Notes      []Note `json:"notes"`
}

// Why a transcribed bar needs comparing with the page.
const (
	CheckGuessed = "guessed" // worked out from the notation and chords, because the TAB is damaged
	CheckMissing = "missing" // nothing could be read, so the bar is empty
	CheckNotes   = "notes"   // the notes read are not the ones printed
	CheckCount   = "count"   // the printed bar numbers disagree with how many bars were read
)

type Measure struct {
	Index        int          `json:"index"`
	Check        string       `json:"check,omitempty"`
	Line         int          `json:"line,omitempty"` // the printed line it was read from, counted from 1
	Chord        string       `json:"chord,omitempty"`
	StrumPattern string       `json:"strumPattern,omitempty"`
	Lyrics       []LyricPoint `json:"lyrics,omitempty"`
	Beats        []Beat       `json:"beats"`
}

type Section struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Measures []Measure `json:"measures"`
}

type Barre struct {
	Fret       int `json:"fret"`
	FromString int `json:"fromString"`
	ToString   int `json:"toString"`
}

type Voicing struct {
	ID            string `json:"id,omitempty"`
	Name          string `json:"name,omitempty"`
	Chord         string `json:"chord"`
	TuningID      string `json:"tuningId,omitempty"`
	TuningStrings []int  `json:"tuningStrings,omitempty"`
	Source        string `json:"source,omitempty"`
	Frets         []int  `json:"frets"`
	Fingers       []int  `json:"fingers,omitempty"`
	BaseFret      int    `json:"baseFret,omitempty"`
	Barre         *Barre `json:"barre,omitempty"`
	Notes         []Note `json:"notes,omitempty"`
	ExpectedMIDI  []int  `json:"expectedMidi,omitempty"`
	CreatedAt     string `json:"createdAt,omitempty"`
}

type SourceDocument struct {
	Kind      string `json:"kind"` // "pdf" | "musicxml" | "gp" | "json"
	Filename  string `json:"filename"`
	URL       string `json:"url"`
	StartPage int    `json:"startPage,omitempty"`
	EndPage   int    `json:"endPage,omitempty"`
	PageCount int    `json:"pageCount,omitempty"`
	BookID    string `json:"bookId,omitempty"`
}

type TranscriptionUsage struct {
	Model            string  `json:"model"`
	PagesProcessed   int     `json:"pagesProcessed"`
	InputTokens      int     `json:"inputTokens"`
	OutputTokens     int     `json:"outputTokens"`
	TotalTokens      int     `json:"totalTokens"`
	EstimatedCostUSD float64 `json:"estimatedCostUsd"`
	TranscribedAt    string  `json:"transcribedAt"`
}

// SongRights records why a library song is free to publish.
type SongRights struct {
	License   string `json:"license"` // "CC0-1.0" | "public-domain"
	SourceURL string `json:"sourceUrl"`
	Credit    string `json:"credit"`
}

type SongAST struct {
	ID                 string              `json:"id"`
	Title              string              `json:"title"`
	Artist             string              `json:"artist"`
	Arranger           string              `json:"arranger,omitempty"`
	Source             string              `json:"source,omitempty"`
	Rights             *SongRights         `json:"rights,omitempty"`
	SourceDocument     *SourceDocument     `json:"sourceDocument,omitempty"`
	TranscriptionUsage *TranscriptionUsage `json:"transcriptionUsage,omitempty"`
	Tempo              float64             `json:"tempo"`
	TimeSignature      TimeSignature       `json:"timeSignature"`
	KeySignature       string              `json:"keySignature"`
	Tuning             GuitarTuning        `json:"tuning"`
	Capo               int                 `json:"capo"`
	YouTubeVideoID     string              `json:"youtubeVideoId,omitempty"`
	LocalAudioFile     string              `json:"localAudioFile,omitempty"`
	SyncPoints         []SyncPoint         `json:"syncPoints"`
	VoicingOverrides   map[string]Voicing  `json:"voicingOverrides"`
	Sections           []Section           `json:"sections"`
	CreatedAt          string              `json:"createdAt"`
	UpdatedAt          string              `json:"updatedAt"`
}

type SongSummary struct {
	ID           string  `json:"id"`
	Title        string  `json:"title"`
	Artist       string  `json:"artist"`
	Arranger     string  `json:"arranger,omitempty"`
	Tempo        float64 `json:"tempo"`
	KeySignature string  `json:"keySignature"`
	TuningName   string  `json:"tuningName"`
	Capo         int     `json:"capo"`
	Bars         int     `json:"bars"`
	PublicDomain bool    `json:"publicDomain"`
	HasWords     bool    `json:"hasWords"`
	UpdatedAt    string  `json:"updatedAt"`
}

type GuitarProfile struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	TuningID        string `json:"tuningId"`
	TuningName      string `json:"tuningName"`
	Strings         []int  `json:"strings"`
	DefaultCapoMode string `json:"defaultCapoMode"`
}

type SemanticAnchor struct {
	SectionID       string  `json:"sectionId"`
	BarIndex        int     `json:"barIndex"`
	BeatOffset      float64 `json:"beatOffset"`
	StringIndex     *int    `json:"stringIndex,omitempty"`
	LyricTokenIndex *int    `json:"lyricTokenIndex,omitempty"`
}

type DrillConfig struct {
	LoopStartBar int     `json:"loopStartBar,omitempty"`
	LoopEndBar   int     `json:"loopEndBar,omitempty"`
	TargetTempo  float64 `json:"targetTempo,omitempty"`
	StepTempo    float64 `json:"stepTempo,omitempty"`
}

type Annotation struct {
	ID          string         `json:"id"`
	SongID      string         `json:"songId"`
	Layer       string         `json:"layer"`
	Anchor      SemanticAnchor `json:"anchor"`
	Body        string         `json:"body"`
	DrillConfig *DrillConfig   `json:"drillConfig,omitempty"`
	CreatedAt   string         `json:"createdAt"`
}

type MeasurePatch struct {
	ID         string `json:"id"`
	SongID     string `json:"songId"`
	BarStart   int    `json:"barStart"`
	BarEnd     int    `json:"barEnd"`
	Author     string `json:"author"`
	Summary    string `json:"summary"`
	BeforeJSON string `json:"beforeJson"`
	AfterJSON  string `json:"afterJson"`
	Status     string `json:"status"`
	CreatedAt  string `json:"createdAt"`
}

type ShareSnapshot struct {
	ID            string `json:"id"`
	OwnerUID      string `json:"ownerUid,omitempty"`
	SongID        string `json:"songId"`
	Mode          string `json:"mode"` // "unlisted" | "e2ee"
	EncryptedBlob string `json:"encryptedBlob,omitempty"`
	PayloadJSON   string `json:"payloadJson,omitempty"`
	CreatedAt     string `json:"createdAt"`
}

// ForSharing returns the transcription alone. The upload it came from, the backing
// recording and the file names that identify them stay with the person who added them.
func (s SongAST) ForSharing() SongAST {
	s.Source = ""
	s.SourceDocument = nil
	s.TranscriptionUsage = nil
	s.LocalAudioFile = ""
	return s
}

// ForSinging returns the words and chords, without the notes.
func (s SongAST) ForSinging() SongAST {
	s = s.ForSharing()
	s.SyncPoints = []SyncPoint{}
	sections := make([]Section, len(s.Sections))
	for i, section := range s.Sections {
		measures := make([]Measure, len(section.Measures))
		for j, m := range section.Measures {
			beats := make([]Beat, len(m.Beats))
			for k, b := range m.Beats {
				b.Notes = []Note{}
				beats[k] = b
			}
			m.Beats, m.Check = beats, ""
			measures[j] = m
		}
		section.Measures = measures
		sections[i] = section
	}
	s.Sections = sections
	return s
}

// Singalong is a set of songs behind one public link.
type Singalong struct {
	Code      string    `json:"code"`
	OwnerUID  string    `json:"ownerUid,omitempty"`
	Title     string    `json:"title"`
	Songs     []SongAST `json:"songs"`
	CreatedAt string    `json:"createdAt"`
	UpdatedAt string    `json:"updatedAt"`
}

// SingalongRecord is how the owner's library remembers a link it made.
type SingalongRecord struct {
	Code      string   `json:"code"`
	Title     string   `json:"title"`
	SongIDs   []string `json:"songIds"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

type AgentRequest struct {
	Prompt     string `json:"prompt"`
	BarStart   int    `json:"barStart"`
	BarEnd     int    `json:"barEnd"`
	TuningName string `json:"tuningName,omitempty"`
	Capo       int    `json:"capo,omitempty"`
}

type AgentResponse struct {
	Explanation      string        `json:"explanation"`
	ValidationIssues []string      `json:"validationIssues"`
	Patch            *MeasurePatch `json:"patch,omitempty"`
}

type SongbookTOCEntry struct {
	Title        string  `json:"title"`
	Artist       string  `json:"artist"`
	StartPage    int     `json:"startPage"`
	EndPage      int     `json:"endPage"`
	KeySignature string  `json:"keySignature,omitempty"`
	Tempo        float64 `json:"tempo,omitempty"`
	TuningID     string  `json:"tuningId,omitempty"`
	Capo         int     `json:"capo,omitempty"`
	Note         string  `json:"-"` // what the player told the AI about this PDF
}

type Songbook struct {
	ID        string             `json:"id"`
	Filename  string             `json:"filename"`
	Title     string             `json:"title"`
	PageCount int                `json:"pageCount"`
	TOC       []SongbookTOCEntry `json:"toc"`
	CreatedAt string             `json:"createdAt"`
}

type OmrMismatch struct {
	MeasureIndex      int    `json:"measureIndex"`
	BeatIndex         int    `json:"beatIndex"`
	String            int    `json:"string"`
	Fret              int    `json:"fret"`
	ExpectedTabMidi   int    `json:"expectedTabMidi"`
	DetectedStaffMidi int    `json:"detectedStaffMidi"`
	DeltaSemitones    int    `json:"deltaSemitones"`
	SuggestedFret     int    `json:"suggestedFret"`
	Message           string `json:"message"`
}

type PdfStrip struct {
	ID           string        `json:"id"`
	SongID       string        `json:"songId"`
	MeasureStart int           `json:"measureStart"`
	MeasureEnd   int           `json:"measureEnd"`
	PageNum      int           `json:"pageNum"`
	ImageURL     string        `json:"imageUrl"`
	Confidence   float64       `json:"confidence"`
	Status       string        `json:"status"` // "verified" | "amber" | "error"
	Mismatches   []OmrMismatch `json:"mismatches"`
	CreatedAt    string        `json:"createdAt"`
}

type TranscriptionRun struct {
	ID               string  `json:"id"`
	SongID           string  `json:"songId"`
	Model            string  `json:"model"`
	Status           string  `json:"status"` // "completed" | "error" | "contents"
	PagesProcessed   int     `json:"pagesProcessed"`
	MeasureCount     int     `json:"measureCount"`
	InputTokens      int     `json:"inputTokens"`
	OutputTokens     int     `json:"outputTokens"`
	TotalTokens      int     `json:"totalTokens"`
	EstimatedCostUSD float64 `json:"estimatedCostUsd"`
	DurationMs       int64   `json:"durationMs"`
	ErrorMessage     string  `json:"errorMessage,omitempty"`
	CreatedAt        string  `json:"createdAt"`
}

type MeasureMastery struct {
	SongID          string  `json:"songId"`
	MeasureIndex    int     `json:"measureIndex"`
	EaseFactor      float64 `json:"easeFactor"`
	IntervalDays    float64 `json:"intervalDays"`
	Repetitions     int     `json:"repetitions"`
	AccuracyEMA     float64 `json:"accuracyEma"`
	MaxCleanBPM     float64 `json:"maxCleanBpm"`
	LastPracticedAt string  `json:"lastPracticedAt"`
	NextReviewAt    string  `json:"nextReviewAt"`
}

type BarTakeResult struct {
	MeasureIndex  int     `json:"measureIndex"`
	Accuracy      float64 `json:"accuracy"`
	TimingDriftMs float64 `json:"timingDriftMs"`
	PitchAccuracy float64 `json:"pitchAccuracy"`
}

type PracticeSession struct {
	ID             string  `json:"id"`
	SongID         string  `json:"songId"`
	Mode           string  `json:"mode"` // "wait" | "listen" | "micro-gym" | "ladder"
	BarStart       int     `json:"barStart"`
	BarEnd         int     `json:"barEnd"`
	TempoPct       int     `json:"tempoPct"`
	Accuracy       float64 `json:"accuracy"`
	TimingDriftMs  float64 `json:"timingDriftMs"`
	SwitchesPerMin int     `json:"switchesPerMin"`
	CreatedAt      string  `json:"createdAt"`
}

type PracticeQueueItem struct {
	SongID            string  `json:"songId"`
	SongTitle         string  `json:"songTitle"`
	Artist            string  `json:"artist"`
	BarStart          int     `json:"barStart"`
	BarEnd            int     `json:"barEnd"`
	Reason            string  `json:"reason"`
	SuggestedMinutes  int     `json:"suggestedMinutes"`
	SuggestedTempoPct int     `json:"suggestedTempoPct"`
	Priority          float64 `json:"priority"`
	AccuracyEMA       float64 `json:"accuracyEma"`
	DueNow            bool    `json:"dueNow"`
}

type PracticeQueueResponse struct {
	TotalMinutes int                 `json:"totalMinutes"`
	Items        []PracticeQueueItem `json:"items"`
}

type SongFolder struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Color     string   `json:"color,omitempty"`
	SongIDs   []string `json:"songIds"`
	CreatedAt string   `json:"createdAt"`
}

type UserLibraryPrefs struct {
	FavoriteSongIDs []string     `json:"favoriteSongIds"`
	Folders         []SongFolder `json:"folders"`
	UpdatedAt       string       `json:"updatedAt,omitempty"`
}

// ResolveTuningStrings returns the 6 open-string MIDI pitches for a voicing.
func ResolveTuningStrings(tuningID string, customStrings []int) ([]int, error) {
	if len(customStrings) > 0 {
		if len(customStrings) != 6 {
			return nil, fmt.Errorf("tuningStrings must have 6 elements, got %d", len(customStrings))
		}
		return customStrings, nil
	}
	if tuningID == "" {
		tuningID = "e-standard"
	}
	if t, ok := StandardTunings[tuningID]; ok {
		return t.Strings, nil
	}
	return nil, fmt.Errorf("unknown tuningId %q", tuningID)
}

// ValidateVoicing verifies a Voicing's fret bounds and MIDI pitch checksums:
// midi == tuning[6 - string] + fret (where tuning is ordered s6..s1).
func ValidateVoicing(v *Voicing) error {
	if v == nil {
		return errors.New("voicing is nil")
	}
	if v.Chord == "" {
		return errors.New("voicing chord symbol is required")
	}
	if v.TuningID == "" {
		v.TuningID = "e-standard"
	}
	tuning, err := ResolveTuningStrings(v.TuningID, v.TuningStrings)
	if err != nil {
		return err
	}

	if len(v.Frets) == 0 && len(v.Notes) == 0 {
		return errors.New("voicing must specify frets or notes")
	}

	if len(v.Frets) > 0 {
		if len(v.Frets) != 6 {
			return fmt.Errorf("frets must have 6 entries (s6..s1), got %d", len(v.Frets))
		}
		played := 0
		for i, f := range v.Frets {
			if f < -1 || f > 24 {
				return fmt.Errorf("fret out of range on string %d: %d", 6-i, f)
			}
			if f >= 0 {
				played++
			}
		}
		if played == 0 {
			return errors.New("voicing must have at least one played string")
		}
	}

	if len(v.ExpectedMIDI) > 0 {
		if len(v.ExpectedMIDI) != 6 {
			return fmt.Errorf("expectedMidi must have 6 entries (s6..s1), got %d", len(v.ExpectedMIDI))
		}
		if len(v.Frets) != 6 {
			return errors.New("frets must be provided when expectedMidi is set")
		}
		for i, fret := range v.Frets {
			expected := v.ExpectedMIDI[i]
			if fret < 0 {
				if expected > 0 {
					return fmt.Errorf("string %d is muted (fret %d) but expectedMidi is %d", 6-i, fret, expected)
				}
				continue
			}
			actual := tuning[i] + fret
			if expected != actual {
				return fmt.Errorf("MIDI checksum mismatch on string %d (fret %d): expected %d, got %d (tuning=%d)", 6-i, fret, expected, actual, tuning[i])
			}
		}
	}

	if len(v.Notes) > 0 {
		derivedFrets := []int{-1, -1, -1, -1, -1, -1}
		for _, n := range v.Notes {
			if n.String < 1 || n.String > 6 {
				return fmt.Errorf("note string out of range [1..6]: %d", n.String)
			}
			if n.Fret < 0 || n.Fret > 24 {
				return fmt.Errorf("note fret out of range [0..24] on string %d: %d", n.String, n.Fret)
			}
			idx := 6 - n.String
			expectedMIDI := tuning[idx] + n.Fret
			if n.MIDI != 0 && n.MIDI != expectedMIDI {
				return fmt.Errorf("MIDI checksum mismatch on string %d (fret %d): note.midi=%d != tuning[%d]+fret (%d)", n.String, n.Fret, n.MIDI, idx, expectedMIDI)
			}
			if len(v.Frets) == 6 && v.Frets[idx] != n.Fret {
				return fmt.Errorf("note fret mismatch on string %d: frets[%d]=%d != note.fret=%d", n.String, idx, v.Frets[idx], n.Fret)
			}
			derivedFrets[idx] = n.Fret
		}
		if len(v.Frets) == 0 {
			v.Frets = derivedFrets
		}
	}

	if v.BaseFret == 0 {
		v.BaseFret = 1
	}

	return nil
}
