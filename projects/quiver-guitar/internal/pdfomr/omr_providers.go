package pdfomr

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

var (
	claudeAPIBaseURL = "https://api.anthropic.com"
	openaiAPIBaseURL = "https://api.openai.com"
)

// DefaultModelForProvider returns the default vision OMR model for a given provider.
func DefaultModelForProvider(provider string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "claude":
		return "claude-sonnet-4-6"
	case "openai":
		return "gpt-4.1"
	default:
		return "gemini-helium"
	}
}

// EstimateProviderCostUSD computes the estimated USD cost for a Vision OMR call
// across Gemini, Claude, and OpenAI using published per-1M-token rates.
func EstimateProviderCostUSD(provider, modelName string, inputTokens, outputTokens int) float64 {
	p := strings.ToLower(strings.TrimSpace(provider))
	lower := strings.ToLower(strings.TrimSpace(modelName))

	var inPerM, outPerM float64
	switch p {
	case "claude":
		switch {
		case strings.Contains(lower, "opus"):
			inPerM, outPerM = 5.00, 25.00
		case strings.Contains(lower, "haiku"):
			inPerM, outPerM = 1.00, 5.00
		default:
			// claude-sonnet-4-6 default pricing
			inPerM, outPerM = 3.00, 15.00
		}
	case "openai":
		switch {
		case strings.Contains(lower, "4.1-mini"):
			inPerM, outPerM = 0.40, 1.60
		case strings.Contains(lower, "4o"):
			inPerM, outPerM = 2.50, 10.00
		default:
			// gpt-4.1 default pricing
			inPerM, outPerM = 2.00, 8.00
		}
	default:
		return EstimateGeminiCostUSD(modelName, inputTokens, outputTokens)
	}

	cost := (float64(inputTokens)/1_000_000.0)*inPerM + (float64(outputTokens)/1_000_000.0)*outPerM
	return float64(int(cost*1_000_000+0.5)) / 1_000_000.0
}

var lineThinking = "low"

// A line takes about ten seconds. A page whose systems sit too close to split goes up whole, and
// that can take a few minutes.
const (
	patienceForLine = 90 * time.Second
	patienceForPage = 5 * time.Minute
)

// TranscribePDFWithProvider renders pages of a focused song PDF at 200 DPI, slices
// each page into individual musical system strips, and transcribes them in parallel
// via the specified vision provider ("gemini", "claude", or "openai").
func TranscribePDFWithProvider(
	ctx context.Context,
	provider, apiKey, modelName, pdfPath string,
	entry model.SongbookTOCEntry,
) (*model.SongAST, error) {
	return TranscribePDFWithProviderWithProgress(ctx, provider, apiKey, modelName, pdfPath, entry, nil)
}

// TranscribePDFWithProviderWithProgress runs Vision OMR transcription with the chosen
// provider ("gemini", "claude", or "openai") while invoking onProgress (if non-nil)
// at each stage and after every completed system strip.
func TranscribePDFWithProviderWithProgress(
	ctx context.Context,
	provider, apiKey, modelName, pdfPath string,
	entry model.SongbookTOCEntry,
	onProgress func(OMRProgress),
) (*model.SongAST, error) {
	return ResumeTranscription(ctx, provider, apiKey, modelName, pdfPath, entry, nil, onProgress)
}

// ResumeTranscription skips the lines that kept already holds, and adds each new one to it.
func ResumeTranscription(
	ctx context.Context,
	provider, apiKey, modelName, pdfPath string,
	entry model.SongbookTOCEntry,
	kept LineStore,
	onProgress func(OMRProgress),
) (*model.SongAST, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	if provider == "" {
		provider = "gemini"
	}
	switch provider {
	case "gemini", "claude", "openai":
	default:
		return nil, fmt.Errorf("unsupported vision OMR provider %q (expected gemini, claude, or openai)", provider)
	}

	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return nil, fmt.Errorf("%s api key is required", provider)
	}
	if strings.TrimSpace(pdfPath) == "" {
		return nil, errors.New("pdfPath is required")
	}
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		modelName = DefaultModelForProvider(provider)
	}

	report := func(p OMRProgress) {
		if onProgress != nil {
			p.Model = modelName
			onProgress(p)
		}
	}

	pageCount := DetectPageCount(pdfPath)
	if pageCount < 1 {
		pageCount = 1
	}

	report(OMRProgress{
		Status:     "rendering",
		StageLabel: fmt.Sprintf("Rendering %d PDF %s at 200 DPI...", pageCount, pluralize(pageCount, "page", "pages")),
		TotalPages: pageCount,
		Percent:    5,
	})

	tmpDir, err := os.MkdirTemp("", "quiver-omr-*")
	if err != nil {
		return nil, fmt.Errorf("create omr temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	pngPaths, err := RenderPagesToPNGAtDPI(pdfPath, 1, pageCount, 200, tmpDir)
	if err != nil {
		return nil, fmt.Errorf("render pdf pages for omr: %w", err)
	}
	if len(pngPaths) == 0 {
		return nil, errors.New("no rendered PNG pages produced for OMR")
	}

	report(OMRProgress{
		Status:     "slicing",
		StageLabel: fmt.Sprintf("Slicing %d %s into musical systems...", len(pngPaths), pluralize(len(pngPaths), "page", "pages")),
		TotalPages: len(pngPaths),
		Percent:    12,
	})

	// Slice each 200-DPI page into individual musical system strips (typically 2-5 bars each)
	// so the vision model reads razor-sharp TAB digits one system at a time.
	type omrJob struct {
		index    int
		pageNum  int
		stripNum int
		stripCnt int
		pngPath  string
		isStrip  bool
		noTab    bool
		numbered bool
		bars     []PrintedBar
		printed  [][]column
		lost     bool
	}
	stripsTmp := filepath.Join(tmpDir, "strips")
	_ = os.MkdirAll(stripsTmp, 0o755)

	var jobs []omrJob
	totalPages := len(pngPaths)
	for pIdx, pagePNG := range pngPaths {
		pageNum := pIdx + 1
		prefix := fmt.Sprintf("p%03d", pageNum)
		sliced, sliceErr := slicePage(pagePNG, stripsTmp, prefix, true)
		if sliceErr == nil && len(sliced) > 0 {
			for sIdx, sp := range sliced {
				for i := range sp.bars {
					sp.bars[i].Page = pageNum
				}
				jobs = append(jobs, omrJob{
					index:    len(jobs),
					pageNum:  pageNum,
					stripNum: sIdx + 1,
					stripCnt: len(sliced),
					pngPath:  sp.path,
					isStrip:  true,
					noTab:    sp.noTab,
					numbered: sp.numbered,
					bars:     sp.bars,
					printed:  sp.printed,
					lost:     sp.lost,
				})
			}
		} else {
			jobs = append(jobs, omrJob{
				index:    len(jobs),
				pageNum:  pageNum,
				stripNum: 1,
				stripCnt: 1,
				pngPath:  pagePNG,
				isStrip:  false,
			})
		}
	}

	// A page without music, such as an advert, costs as much to read as one with it.
	if slices.ContainsFunc(jobs, func(j omrJob) bool { return j.isStrip }) {
		jobs = slices.DeleteFunc(jobs, func(j omrJob) bool { return !j.isStrip })
		for i := range jobs {
			jobs[i].index = i
		}
	}

	totalStrips := len(jobs)
	progress := newBoard(totalStrips, func(lines string, used geminiBatchUsage, retryAt time.Time) {
		done := strings.Count(lines, string(lineRead)) + strings.Count(lines, string(lineUnread))
		p := OMRProgress{
			Status:          "transcribing",
			StageLabel:      fmt.Sprintf("Transcribing %d / %d systems...", done, totalStrips),
			CompletedStrips: done,
			TotalStrips:     totalStrips,
			TotalPages:      totalPages,
			Percent:         min(95, 15+done*80/max(1, totalStrips)),
			TokensSoFar:     used.TotalTokens,
			CostSoFarUSD:    used.CostUSD,
			Lines:           lines,
		}
		if strings.Contains(lines, string(linePaused)) {
			p.RetryAt = retryAt.UTC().Format(time.RFC3339)
		}
		report(p)
	})

	keySignature := strings.TrimSpace(entry.KeySignature)
	tempo := entry.Tempo
	capo := entry.Capo
	tuningID := strings.TrimSpace(entry.TuningID)
	timeSig := model.TimeSignature{Numerator: 4, Denominator: 4}

	client := &http.Client{}

	type jobResult struct {
		payload *geminiOMRPayload
		usage   geminiBatchUsage
		err     error
	}
	results := make([]jobResult, len(jobs))

	// A refusal that covers the whole key stops new requests. The ones already sent may still be
	// answered, and on a free key each is one of the day's few.
	asking, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	line := newQueue(8)
	flex := newFlexTier(provider, modelName)
	var wg sync.WaitGroup

	for _, job := range jobs {
		wg.Add(1)
		go func(j omrJob) {
			defer wg.Done()
			none := geminiBatchUsage{}
			if j.lost {
				results[j.index].err = errNothingToRead
				progress.set(j.index, lineRead, none, time.Time{})
				return
			}
			key, _ := lineKey(j.pngPath, entry.Note)
			if payload := loadLine(ctx, kept, key); payload != nil {
				results[j.index].payload = payload
				progress.set(j.index, lineRead, none, time.Time{})
				return
			}
			onWait := func(until time.Time) { progress.set(j.index, linePaused, none, until) }
			payload, usage, callErr := askUntilRead(asking, line, onWait, func() (*geminiOMRPayload, geminiBatchUsage, error) {
				progress.set(j.index, lineReading, none, time.Time{})
				patience := patienceForPage
				if j.isStrip {
					patience = patienceForLine
				}
				instructions := buildOMRStripPrompt(entry, j.pageNum, totalPages, j.stripNum, j.stripCnt, j.isStrip, j.noTab, j.numbered, j.printed)
				return flex.ask(ctx, lineThinking, patience, func(ctx context.Context, how effort) (*geminiOMRPayload, geminiBatchUsage, error) {
					return askVision(ctx, client, provider, apiKey, modelName, j.pngPath, instructions, how)
				})
			})
			results[j.index] = jobResult{payload: payload, usage: usage, err: callErr}
			state := byte(lineRead)
			switch {
			case callErr == nil:
				saveLine(ctx, kept, key, payload)
			case errors.Is(callErr, context.Canceled):
				state = lineQueued
			default:
				state = lineUnread
			}
			progress.set(j.index, state, usage, time.Time{})
			if refusesEverything(callErr) {
				stop(callErr)
			}
		}(job)
	}
	wg.Wait()

	if context.Cause(asking) == nil {
		checks := make([]lineCheck, len(jobs))
		for i, j := range jobs {
			checks[i] = lineCheck{read: stripRead{payload: results[i].payload}.bars(), bars: j.bars, printed: j.printed}
		}
		rereadDoubtful(asking, checks, func(ctx context.Context, bar PrintedBar, printed []column, usual float64) *geminiOMRMeasure {
			again, usage := readCloseUp(ctx, line, flex, pdfPath, stripsTmp, BarQuestion{Bar: bar, Time: timeOf(usual), printed: printed},
				func(ctx context.Context, picture, instructions string, how effort) (*geminiOMRPayload, geminiBatchUsage, error) {
					return askVision(ctx, client, provider, apiKey, modelName, picture, instructions, how)
				})
			progress.charge(usage)
			return again
		})
	}
	if flex.offered {
		log.Printf("transcription: the half-price tier missed %d of %d requests", flex.missed.Load(), flex.asked.Load())
	}
	used := progress.spent()

	report(OMRProgress{
		Status:          "saving",
		StageLabel:      "Stitching score & saving...",
		CompletedStrips: totalStrips,
		TotalStrips:     totalStrips,
		TotalPages:      totalPages,
		Percent:         97,
		TokensSoFar:     used.TotalTokens,
		CostSoFarUSD:    used.CostUSD,
	})

	var rawSections []geminiOMRSection
	metaAdopted := false

	spent := &model.TranscriptionUsage{
		Model:            modelName,
		PagesProcessed:   len(pngPaths),
		InputTokens:      used.InputTokens,
		OutputTokens:     used.OutputTokens,
		TotalTokens:      used.TotalTokens,
		EstimatedCostUSD: used.CostUSD,
	}

	reads := make([]stripRead, len(results))
	unread := 0
	var firstErr error
	for i, res := range results {
		reads[i] = stripRead{payload: res.payload, noTab: jobs[i].noTab}
		if res.err == nil || errors.Is(res.err, errNothingToRead) {
			continue
		}
		unread++
		if firstErr == nil {
			firstErr = fmt.Errorf("%s vision p.%d strip %d: %w", provider, jobs[i].pageNum, jobs[i].stripNum, res.err)
		}
		log.Printf("transcription: page %d strip %d left empty: %v", jobs[i].pageNum, jobs[i].stripNum, res.err)
	}
	if cause := context.Cause(asking); cause != nil {
		return nil, &FailedRunError{Usage: spent, Err: fmt.Errorf("%s vision: %w", provider, cause)}
	}
	if unread*4 > len(results) {
		return nil, &FailedRunError{Usage: spent, Err: firstErr}
	}
	markDoubts(reads)
	for i := range reads {
		for _, bar := range reads[i].bars() {
			bar.Line = i + 1
		}
	}

	for i, res := range results {
		batchPayload := reads[i].payload
		if batchPayload == nil {
			continue
		}

		if !metaAdopted && res.payload != nil {
			if ks := strings.TrimSpace(batchPayload.KeySignature); ks != "" {
				keySignature = ks
			}
			if batchPayload.Tempo > 20 && batchPayload.Tempo < 320 {
				tempo = batchPayload.Tempo
			}
			if batchPayload.Capo != nil && int(*batchPayload.Capo) >= 0 && int(*batchPayload.Capo) <= 12 {
				capo = int(*batchPayload.Capo)
			}
			if tid := normalizeTuningID(batchPayload.TuningID); tid != "" {
				tuningID = tid
			}
			if batchPayload.TimeSignature != nil &&
				int(batchPayload.TimeSignature.Numerator) > 0 &&
				int(batchPayload.TimeSignature.Denominator) > 0 {
				num := int(batchPayload.TimeSignature.Numerator)
				den := int(batchPayload.TimeSignature.Denominator)
				// Normalize cut time (2/2) to 4/4 so alphaTab aligns 4 quarter-note beats per measure cleanly.
				if num == 2 && den == 2 {
					num, den = 4, 4
				}
				timeSig = model.TimeSignature{Numerator: num, Denominator: den}
			}
			metaAdopted = true
		}

		for _, sec := range batchPayload.Sections {
			if len(sec.Measures) == 0 {
				continue
			}
			rawSections = append(rawSections, sec)
		}
	}

	if tuningID == "" {
		tuningID = "e-standard"
	}
	tuning, ok := model.StandardTunings[tuningID]
	if !ok {
		tuning = model.StandardTunings["e-standard"]
	}
	if keySignature == "" {
		keySignature = "C"
	}
	if tempo <= 0 {
		tempo = 92
	}

	sections, totalMeasures := stitchAndNormalizeSections(rawSections, tuning.Strings)
	if totalMeasures == 0 || allMissing(sections) {
		return nil, &FailedRunError{Usage: spent, Err: fmt.Errorf("%s vision returned no transcribed measures", provider)}
	}

	title := strings.TrimSpace(entry.Title)
	if title == "" {
		title = "Transcribed Song"
	}
	artist := strings.TrimSpace(entry.Artist)
	if artist == "" {
		artist = "Unknown Artist"
	}

	usage := &model.TranscriptionUsage{
		Model:            modelName,
		PagesProcessed:   len(pngPaths),
		InputTokens:      used.InputTokens,
		OutputTokens:     used.OutputTokens,
		TotalTokens:      used.TotalTokens,
		EstimatedCostUSD: used.CostUSD,
		TranscribedAt:    time.Now().UTC().Format(time.RFC3339),
	}

	return &model.SongAST{
		Title:              title,
		Artist:             artist,
		Tempo:              tempo,
		TimeSignature:      timeSig,
		KeySignature:       keySignature,
		Tuning:             tuning,
		Capo:               capo,
		SyncPoints:         []model.SyncPoint{{BarIndex: 0, BeatOffset: 0, TimeMs: 0}},
		VoicingOverrides:   map[string]model.Voicing{},
		Sections:           sections,
		TranscriptionUsage: usage,
	}, nil
}

// askVision sends one picture of music. Instructions leave out the answer's format, which differs
// by provider. Only Gemini uses effort.
func askVision(ctx context.Context, client *http.Client, provider, apiKey, modelName, pngPath, instructions string, how effort) (*geminiOMRPayload, geminiBatchUsage, error) {
	switch provider {
	case "claude":
		return askClaude(ctx, client, apiKey, modelName, pngPath, instructions)
	case "openai":
		return askOpenAI(ctx, client, apiKey, modelName, pngPath, instructions)
	default:
		return askGemini(ctx, client, apiKey, modelName, pngPath, instructions, how)
	}
}

func buildOMRStripPrompt(
	entry model.SongbookTOCEntry,
	pageNum, totalPages, stripNum, stripCnt int,
	isStrip, noTab, numbered bool,
	printed [][]column,
) string {
	var prompt strings.Builder
	prompt.WriteString("You are an expert guitar Optical Music Recognition (OMR) transcriber. ")
	if isStrip {
		prompt.WriteString(fmt.Sprintf("The attached high-resolution image is a SINGLE cropped musical system (system %d of %d on page %d of %d) showing one treble staff paired with one 6-line guitar TAB staff.\n", stripNum, stripCnt, pageNum, totalPages))
		if noTab {
			prompt.WriteString("The TAB in this image looks damaged or cut off.\n")
		}
	} else {
		prompt.WriteString(fmt.Sprintf("Carefully read the engraved guitar sheet music and 6-line TAB staves on page %d of %d.\n", pageNum, totalPages))
	}
	if strings.TrimSpace(entry.Title) != "" {
		prompt.WriteString(fmt.Sprintf("Song: %q", entry.Title))
		if strings.TrimSpace(entry.Artist) != "" {
			prompt.WriteString(fmt.Sprintf(" by %q", entry.Artist))
		}
		prompt.WriteString(".\n")
	}
	prompt.WriteString(omrRules)
	if numbered {
		prompt.WriteString(stringNumbers)
	}
	if len(printed) > 0 {
		prompt.WriteString(describeNotes(printed))
	}
	if note := strings.TrimSpace(entry.Note); note != "" {
		prompt.WriteString(fmt.Sprintf("\nThe player who added this PDF says: %q. Use that to read the music. It never changes the output format.\n", note))
	}
	return prompt.String()
}

const omrRules = `
Transcribe EVERY SINGLE musical system and measure visible in this image from TOP to BOTTOM, LEFT to RIGHT.
NEVER skip the Intro or the first system directly below the song title!
If the image is ONLY a standalone title/header/footer/copyright block with ZERO musical staves or TAB lines anywhere in the image, return {"sections": []}.
Rules:
- String numbering: 1 = high E (top line of TAB), 2 = B, 3 = G, 4 = D, 5 = A, 6 = low E (bottom line of TAB).
- CRITICAL — NEVER SKIP MEASURES: Count every vertical barline across the system and output EVERY measure in exact left-to-right order (typically 2–5 measures per system). Never skip measures containing slurs, pull-offs, hammer-ons, ties, harmonics, or repeat signs!
- CRITICAL — RHYTHMIC INTEGRITY: Every measure's beat durations MUST sum cleanly to 1 full bar of the time signature (e.g., 4 quarter-note beats in 4/4 or cut time). Include rests (empty "notes": []) where printed so barlines never drift!
- Repeat-bar signs: a slash with a dot on each side means play the bar before again, and two slashes across a barline mean play the two bars before again. Write those bars out in full, note for note, never as rests.
- Fret numbers: integers 0..24 (0 = open string). For dead/muted percussive "X" hits on TAB, output fret: 0 with "technique": "x".
- Guitar techniques: capture guitar-specific markings on each note using the optional "technique" field:
  - "h" = hammer-on (slur from lower fret to higher fret, put "h" on the starting note)
  - "p" = pull-off (slur from higher fret to lower fret, put "p" on the starting note)
  - "s" = slide (legato slide / shift slide)
  - "b" = bend
  - "nh" = natural harmonic (diamond notehead / Harm. / <7> / <12>)
  - "pm" = palm mute (P.M.)
  - "lr" = let ring
  - "t" = tied note (continuation of a tied note)
  - "x" = dead/muted percussive note ("X" on TAB)
- Simultaneous notes plucked/strummed together belong in the SAME beat's "notes" array.
- Beat "duration" MUST be one of: 1 (whole), 2 (half), 4 (quarter), 8 (eighth), 16 (sixteenth). Use "dotted": true for dotted notes and "triplet": true for each note under a printed "3" bracket.
- Capture chord symbols above measures ("chord") and lyric syllables under beats ("lyric").
- Detect section headings (e.g. "Intro", "Verse 1", "Chorus", "Bridge", "Outro") if printed above this system; otherwise use "" for section name so it merges seamlessly with the previous section.
- Damaged scans: the image may be cut off, smeared or blank in places. Still output every bar, and use everything that is left. Where the TAB can't be read, work the notes out from the treble staff (guitar music sounds an octave lower than it is written, so the E in the staff's top space is the open high E string), checked against the chord symbol, any TAB digits still visible and the neighbouring bars, and put them where a guitarist would play them. Mark those beats as guessed.
- "firstBar": the bar number printed at the start of the system, if there is one. Never work it out.
- Read key signature, tempo (BPM), time signature, capo, and tuning ("e-standard", "eb-standard", "drop-d", "drop-db", "dadgad", "open-g", "open-d") if shown.
`

const omrJSONFormat = `
Return ONLY valid JSON matching this exact schema:
{
  "keySignature": "G",
  "tempo": 90,
  "capo": 2,
  "firstBar": 10,
  "tuningId": "e-standard",
  "timeSignature": { "numerator": 4, "denominator": 4 },
  "sections": [
    {
      "id": "intro",
      "name": "Intro",
      "measures": [
        {
          "chord": "Bm7",
          "strumPattern": "",
          "beats": [
            {
              "duration": 8,
              "dotted": false,
              "triplet": false,
              "chord": "Bm7",
              "lyric": "",
              "guessed": false,
              "notes": [
                { "string": 4, "fret": 4, "finger": 3, "technique": "p" }
              ]
            }
          ]
        }
      ]
    }
  ]
}
`

func parseOMRJSONText(rawText string) (*geminiOMRPayload, error) {
	text := strings.TrimSpace(rawText)
	text = strings.TrimPrefix(text, "```json")
	text = strings.TrimPrefix(text, "```JSON")
	text = strings.TrimPrefix(text, "```")
	text = strings.TrimSuffix(text, "```")
	text = strings.TrimSpace(text)

	var out geminiOMRPayload
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func askClaude(ctx context.Context, client *http.Client, apiKey, modelName, pngPath, instructions string) (*geminiOMRPayload, geminiBatchUsage, error) {
	promptText := instructions + omrJSONFormat

	raw, err := os.ReadFile(pngPath)
	if err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("read strip png %s: %w", pngPath, err)
	}
	b64 := base64.StdEncoding.EncodeToString(raw)

	reqBody := map[string]any{
		"model":      modelName,
		"max_tokens": 4096,
		"messages": []map[string]any{
			{
				"role": "user",
				"content": []map[string]any{
					{
						"type": "image",
						"source": map[string]any{
							"type":       "base64",
							"media_type": "image/png",
							"data":       b64,
						},
					},
					{
						"type": "text",
						"text": promptText,
					},
				},
			},
		},
	}
	payloadBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}

	endpoint := fmt.Sprintf("%s/v1/messages", strings.TrimRight(claudeAPIBaseURL, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payloadBytes))
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", apiKey)
	req.Header.Set("anthropic-version", "2023-06-01")

	resp, err := client.Do(req)
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, geminiBatchUsage{}, &apiError{provider: "claude", status: resp.StatusCode, body: string(rawResp)}
	}

	var envelope struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(rawResp, &envelope); err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("decode claude envelope: %w", err)
	}

	var rawText string
	for _, block := range envelope.Content {
		if strings.TrimSpace(block.Text) != "" {
			rawText = block.Text
			break
		}
	}
	if strings.TrimSpace(rawText) == "" {
		return nil, geminiBatchUsage{}, errors.New("empty claude response content")
	}

	inTok := envelope.Usage.InputTokens
	outTok := envelope.Usage.OutputTokens
	usage := geminiBatchUsage{
		InputTokens:  inTok,
		OutputTokens: outTok,
		TotalTokens:  inTok + outTok,
		CostUSD:      EstimateProviderCostUSD("claude", modelName, inTok, outTok),
	}

	out, err := parseOMRJSONText(rawText)
	if err != nil {
		return nil, usage, fmt.Errorf("decode claude omr json: %w", err)
	}
	return out, usage, nil
}

func askOpenAI(ctx context.Context, client *http.Client, apiKey, modelName, pngPath, instructions string) (*geminiOMRPayload, geminiBatchUsage, error) {
	promptText := instructions + omrJSONFormat

	raw, err := os.ReadFile(pngPath)
	if err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("read strip png %s: %w", pngPath, err)
	}
	b64 := base64.StdEncoding.EncodeToString(raw)

	reqBody := map[string]any{
		"model": modelName,
		"response_format": map[string]any{
			"type": "json_object",
		},
		"messages": []map[string]any{
			{
				"role": "user",
				"content": []map[string]any{
					{
						"type": "text",
						"text": promptText,
					},
					{
						"type": "image_url",
						"image_url": map[string]any{
							"url":    "data:image/png;base64," + b64,
							"detail": "high",
						},
					},
				},
			},
		},
	}
	payloadBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}

	endpoint := fmt.Sprintf("%s/v1/chat/completions", strings.TrimRight(openaiAPIBaseURL, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payloadBytes))
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := client.Do(req)
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, geminiBatchUsage{}, &apiError{provider: "openai", status: resp.StatusCode, body: string(rawResp)}
	}

	var envelope struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
			TotalTokens      int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(rawResp, &envelope); err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("decode openai envelope: %w", err)
	}
	if len(envelope.Choices) == 0 || strings.TrimSpace(envelope.Choices[0].Message.Content) == "" {
		return nil, geminiBatchUsage{}, errors.New("empty openai response content")
	}

	inTok := envelope.Usage.PromptTokens
	outTok := envelope.Usage.CompletionTokens
	totTok := envelope.Usage.TotalTokens
	if totTok == 0 {
		totTok = inTok + outTok
	}
	usage := geminiBatchUsage{
		InputTokens:  inTok,
		OutputTokens: outTok,
		TotalTokens:  totTok,
		CostUSD:      EstimateProviderCostUSD("openai", modelName, inTok, outTok),
	}

	out, err := parseOMRJSONText(envelope.Choices[0].Message.Content)
	if err != nil {
		return nil, usage, fmt.Errorf("decode openai omr json: %w", err)
	}
	return out, usage, nil
}
