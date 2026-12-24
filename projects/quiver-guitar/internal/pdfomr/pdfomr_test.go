package pdfomr

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestSlicePageIntoSystemStrips(t *testing.T) {
	dir := t.TempDir()
	pagePath := filepath.Join(dir, "multi_system_page.png")

	const (
		width  = 1000
		height = 1400
	)
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	white := color.RGBA{R: 255, G: 255, B: 255, A: 255}
	black := color.RGBA{R: 20, G: 20, B: 20, A: 255}
	draw.Draw(img, img.Bounds(), &image.Uniform{white}, image.Point{}, draw.Src)

	// Tiny header band (height 12px < 4% of 1400 = 56px) — should be ignored.
	drawFilledRect(img, 300, 20, 400, 12, black)

	// Draw 3 realistic music systems (each ~200px tall: 5 treble lines + 6 tab lines, separated by ~150px whitespace).
	systemTops := []int{160, 510, 860}
	for _, top := range systemTops {
		// 5-line treble staff
		for i := 0; i < 5; i++ {
			drawHLine(img, 60, 940, top+i*12, black)
		}
		// Connector bar on left spanning staff + tab (keeps staff and tab grouped as one system)
		drawVLine(img, 60, top, top+196, black)
		drawVLine(img, 61, top, top+196, black)
		drawVLine(img, 940, top, top+196, black)
		// 6-line TAB staff
		for i := 0; i < 6; i++ {
			drawHLine(img, 60, 940, top+126+i*14, black)
		}
	}

	// Tiny footer page number (height 14px < 4% of 1400) — should be ignored.
	drawFilledRect(img, 480, 1340, 40, 14, black)

	f, err := os.Create(pagePath)
	if err != nil {
		t.Fatalf("create test page png: %v", err)
	}
	if err := png.Encode(f, img); err != nil {
		t.Fatalf("encode test page png: %v", err)
	}
	_ = f.Close()

	outDir := filepath.Join(dir, "strips")
	strips, err := SlicePageIntoSystemStrips(pagePath, outDir, "testpage")
	if err != nil {
		t.Fatalf("SlicePageIntoSystemStrips: %v", err)
	}
	if len(strips) != 3 {
		t.Fatalf("got %d strips, want 3 (%v)", len(strips), strips)
	}

	for i, sp := range strips {
		sf, err := os.Open(sp)
		if err != nil {
			t.Fatalf("open strip %d: %v", i, err)
		}
		cfg, err := png.DecodeConfig(sf)
		_ = sf.Close()
		if err != nil {
			t.Fatalf("decode strip %d: %v", i, err)
		}
		if cfg.Width != width {
			t.Fatalf("strip %d width=%d, want %d", i, cfg.Width, width)
		}
		if cfg.Height < 190 || cfg.Height > 235 {
			t.Fatalf("strip %d height=%d, expected ~213px", i, cfg.Height)
		}
	}
}

func TestCrossValidateNotes(t *testing.T) {
	eStd := model.StandardTunings["e-standard"].Strings // {40, 45, 50, 55, 59, 64}

	// 1. Exact matches (including +12 guitar octave transposition) -> verified
	exact := []OmrNoteCandidate{
		{MeasureIndex: 0, BeatIndex: 0, StaffMidi: 40, String: 6, Fret: 0, StaffConfidence: 0.96, TabConfidence: 0.94},
		{MeasureIndex: 0, BeatIndex: 1, StaffMidi: 48 + 12, String: 5, Fret: 3, StaffConfidence: 0.95, TabConfidence: 0.95},
		{MeasureIndex: 0, BeatIndex: 2, StaffMidi: 64 + 12, String: 1, Fret: 0, StaffConfidence: 0.98, TabConfidence: 0.97},
	}
	conf, status, mismatches := CrossValidateNotes(exact, eStd)
	if status != "verified" || conf < 0.85 || len(mismatches) != 0 {
		t.Fatalf("exact match: got conf=%.3f status=%q mismatches=%+v, want verified with 0 mismatches", conf, status, mismatches)
	}

	// 2. 1-semitone fret mismatch -> amber with exact SuggestedFret
	// String 2 open = 59. TAB read fret 3 (MIDI 62), Staff read MIDI 61 (fret 2).
	withMismatch := []OmrNoteCandidate{
		{MeasureIndex: 4, BeatIndex: 0, StaffMidi: 40, String: 6, Fret: 0, StaffConfidence: 0.96, TabConfidence: 0.96},
		{MeasureIndex: 5, BeatIndex: 1, StaffMidi: 61, String: 2, Fret: 3, StaffConfidence: 0.95, TabConfidence: 0.75},
	}
	conf2, status2, mismatches2 := CrossValidateNotes(withMismatch, eStd)
	if status2 != "amber" {
		t.Fatalf("mismatch status=%q (conf=%.3f), want amber", status2, conf2)
	}
	if len(mismatches2) != 1 {
		t.Fatalf("expected 1 mismatch, got %+v", mismatches2)
	}
	m := mismatches2[0]
	if m.MeasureIndex != 5 || m.BeatIndex != 1 || m.ExpectedTabMidi != 62 || m.DetectedStaffMidi != 61 || m.DeltaSemitones != -1 || m.SuggestedFret != 2 {
		t.Fatalf("unexpected mismatch details: %+v", m)
	}

	// 3. Very low confidence -> error
	lowConf := []OmrNoteCandidate{
		{MeasureIndex: 0, BeatIndex: 0, StaffMidi: 40, String: 6, Fret: 0, StaffConfidence: 0.30, TabConfidence: 0.35},
	}
	conf3, status3, _ := CrossValidateNotes(lowConf, eStd)
	if status3 != "error" || conf3 >= 0.5 {
		t.Fatalf("low confidence: got conf=%.3f status=%q, want error (<0.5)", conf3, status3)
	}
}

func TestExtractTOCAndSyntheticStrip(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")

	popTOC := ExtractTOC("", "pop-acoustic-standards.pdf", 120, "", "")
	if len(popTOC) != 15 {
		t.Fatalf("expected 15 pop standards TOC entries, got %d", len(popTOC))
	}
	if popTOC[0].Title != "Africa" || popTOC[0].StartPage != 5 || popTOC[0].EndPage != 14 {
		t.Fatalf("unexpected first pop TOC entry: %+v", popTOC[0])
	}
	if popTOC[14].Title != "Time to Say Goodbye" || popTOC[14].StartPage != 113 || popTOC[14].EndPage != 120 {
		t.Fatalf("unexpected last pop TOC entry: %+v", popTOC[14])
	}

	singleTOC := ExtractTOC("", "my-fingerstyle-chart.pdf", 6, "", "")
	if len(singleTOC) != 1 || singleTOC[0].StartPage != 1 || singleTOC[0].EndPage != 6 {
		t.Fatalf("unexpected single TOC: %+v", singleTOC)
	}

	outPNG := filepath.Join(t.TempDir(), "synthetic_strip.png")
	if err := GenerateSyntheticStripPNG(outPNG, "Africa", 0, 3); err != nil {
		t.Fatalf("GenerateSyntheticStripPNG: %v", err)
	}
	f, err := os.Open(outPNG)
	if err != nil {
		t.Fatalf("open synthetic png: %v", err)
	}
	defer f.Close()
	cfg, err := png.DecodeConfig(f)
	if err != nil {
		t.Fatalf("decode synthetic png: %v", err)
	}
	if cfg.Width != 1200 || cfg.Height != 260 {
		t.Fatalf("synthetic png dims=%dx%d, want 1200x260", cfg.Width, cfg.Height)
	}
}

func buildMinimalMultiPagePDF(numPages int) []byte {
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")

	offsets := make([]int, 0, numPages+3)
	writeObj := func(objNum int, body string) {
		offsets = append(offsets, buf.Len())
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", objNum, body)
	}

	// 1: Catalog, 2: Pages, 3..3+numPages-1: Page objects
	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")

	kids := make([]string, 0, numPages)
	for i := 0; i < numPages; i++ {
		kids = append(kids, fmt.Sprintf("%d 0 R", 3+i))
	}
	writeObj(2, fmt.Sprintf("<< /Type /Pages /Kids [ %s ] /Count %d >>", strings.Join(kids, " "), numPages))

	for i := 0; i < numPages; i++ {
		writeObj(3+i, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>")
	}

	xrefPos := buf.Len()
	fmt.Fprintf(&buf, "xref\n0 %d\n", len(offsets)+1)
	buf.WriteString("0000000000 65535 f \n")
	for _, off := range offsets {
		fmt.Fprintf(&buf, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&buf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xrefPos)
	return buf.Bytes()
}

func TestSplitPDFPages(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdfseparate", "pdfseparate"); err != nil {
		t.Skip("pdfseparate not installed on host")
	}
	if _, err := findBinary("/opt/homebrew/bin/pdfunite", "pdfunite"); err != nil {
		t.Skip("pdfunite not installed on host")
	}

	dir := t.TempDir()
	srcPDF := filepath.Join(dir, "book.pdf")
	if err := os.WriteFile(srcPDF, buildMinimalMultiPagePDF(5), 0o644); err != nil {
		t.Fatalf("write src pdf: %v", err)
	}
	if got := DetectPageCount(srcPDF); got != 5 {
		t.Fatalf("src page count=%d, want 5", got)
	}

	// Multi-page split (pages 2..4 -> 3 pages)
	multiOut := filepath.Join(dir, "out", "song-pp2-4.pdf")
	if err := SplitPDFPages(srcPDF, 2, 4, multiOut); err != nil {
		t.Fatalf("SplitPDFPages(2,4): %v", err)
	}
	if got := DetectPageCount(multiOut); got != 3 {
		t.Fatalf("multi split page count=%d, want 3", got)
	}

	// Single-page split (page 3..3 -> 1 page)
	singleOut := filepath.Join(dir, "out", "song-pp3-3.pdf")
	if err := SplitPDFPages(srcPDF, 3, 3, singleOut); err != nil {
		t.Fatalf("SplitPDFPages(3,3): %v", err)
	}
	if got := DetectPageCount(singleOut); got != 1 {
		t.Fatalf("single split page count=%d, want 1", got)
	}
}

func TestTranscribePDFWithGeminiMock(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}

	dir := t.TempDir()
	srcPDF := filepath.Join(dir, "focused.pdf")
	if err := os.WriteFile(srcPDF, buildMinimalMultiPagePDF(3), 0o644); err != nil {
		t.Fatalf("write pdf: %v", err)
	}

	var batchCalls int32
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&batchCalls, 1)
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(r.Body)
		reqText := buf.String()

		var payload string
		switch {
		case strings.Contains(reqText, "page 1 of 3"):
			payload = `{
				"keySignature": "G",
				"tempo": 84,
				"capo": 2,
				"tuningId": "e-standard",
				"timeSignature": {"numerator": 2, "denominator": 2},
				"sections": [
					{
						"id": "intro",
						"name": "Intro",
						"measures": [
							{
								"chord": "G",
								"beats": [
									{"duration": 8, "chord": "G", "notes": [{"string": 6, "fret": 3}, {"string": 9, "fret": 1}]},
									{"duration": 7, "notes": [{"string": 4, "fret": 0}]}
								]
							}
						]
					}
				]
			}`
		case strings.Contains(reqText, "page 2 of 3"):
			payload = `{
				"sections": [
					{
						"name": "",
						"measures": [
							{
								"chord": "Em",
								"beats": [
									{"duration": 4, "lyric": "Oh", "notes": [{"string": 6, "fret": 0}]}
								]
							}
						]
					}
				]
			}`
		default:
			payload = `{
				"sections": [
					{
						"id": "verse",
						"name": "Verse 1",
						"measures": [
							{
								"chord": "C",
								"beats": [
									{"duration": 4, "notes": [{"string": 5, "fret": 3}]}
								]
							}
						]
					}
				]
			}`
		}

		respObj := map[string]any{
			"id":     "v1_test_interaction",
			"status": "completed",
			"steps": []map[string]any{
				{
					"type": "model_output",
					"content": []map[string]any{
						{"type": "text", "text": payload},
					},
				},
			},
			"usage": map[string]any{
				"total_input_tokens":   1000,
				"total_output_tokens":  400,
				"total_thought_tokens": 100,
				"total_tokens":         1500,
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(respObj)
	}))
	defer mockServer.Close()

	origBase := geminiAPIBaseURL
	geminiAPIBaseURL = mockServer.URL
	defer func() { geminiAPIBaseURL = origBase }()

	song, err := TranscribePDFWithGemini(context.Background(), "test-key", "gemini-4-hydrogen", srcPDF, model.SongbookTOCEntry{
		Title:  "Test Song",
		Artist: "Test Artist",
	})
	if err != nil {
		t.Fatalf("TranscribePDFWithGemini: %v", err)
	}
	if got := atomic.LoadInt32(&batchCalls); got != 3 {
		t.Fatalf("expected 3 per-page/strip calls for 3 pages, got %d", got)
	}
	if song.KeySignature != "G" || song.Tempo != 84 || song.Capo != 2 {
		t.Fatalf("unexpected metadata: key=%q tempo=%v capo=%d", song.KeySignature, song.Tempo, song.Capo)
	}
	if song.TimeSignature.Numerator != 4 || song.TimeSignature.Denominator != 4 {
		t.Fatalf("expected 2/2 normalized to 4/4, got %d/%d", song.TimeSignature.Numerator, song.TimeSignature.Denominator)
	}
	if len(song.Sections) != 2 || song.Sections[0].Name != "Intro" || len(song.Sections[0].Measures) != 2 || song.Sections[1].Name != "Verse 1" {
		t.Fatalf("unexpected stitched sections: %+v", song.Sections)
	}
	// Verify sequential indices 0, 1, 2
	if song.Sections[0].Measures[0].Index != 0 || song.Sections[0].Measures[1].Index != 1 || song.Sections[1].Measures[0].Index != 2 {
		t.Fatalf("non-sequential measure indices")
	}
	// Invalid string 9 dropped, duration 7 normalized to 8, MIDI calculated (40+3=43)
	b0 := song.Sections[0].Measures[0].Beats[0]
	b1 := song.Sections[0].Measures[0].Beats[1]
	if len(b0.Notes) != 1 || b0.Notes[0].MIDI != 43 {
		t.Fatalf("unexpected beat 0 notes: %+v", b0.Notes)
	}
	if b1.Duration != 8 {
		t.Fatalf("expected duration 7 normalized to 8, got %d", b1.Duration)
	}
	if song.TranscriptionUsage == nil || song.TranscriptionUsage.TotalTokens != 4500 || song.TranscriptionUsage.EstimatedCostUSD <= 0 {
		t.Fatalf("unexpected transcription usage: %+v", song.TranscriptionUsage)
	}
}

func TestTranscribePDFWithClaudeMock(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}

	dir := t.TempDir()
	srcPDF := filepath.Join(dir, "claude_song.pdf")
	if err := os.WriteFile(srcPDF, buildMinimalMultiPagePDF(2), 0o644); err != nil {
		t.Fatalf("write pdf: %v", err)
	}

	var calls int32
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		if r.URL.Path != "/v1/messages" {
			t.Errorf("unexpected claude path: %s", r.URL.Path)
		}
		if r.Header.Get("x-api-key") != "sk-ant-test-key" {
			t.Errorf("missing or wrong x-api-key header: %q", r.Header.Get("x-api-key"))
		}
		if r.Header.Get("anthropic-version") != "2023-06-01" {
			t.Errorf("missing or wrong anthropic-version header: %q", r.Header.Get("anthropic-version"))
		}

		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode claude request: %v", err)
		}
		if body["model"] != "claude-sonnet-4-6" {
			t.Errorf("unexpected model: %v", body["model"])
		}

		// Wrap JSON in ```json fences to verify fence stripping.
		payload := "```json\n" + `{
			"keySignature": "D",
			"tempo": 108,
			"tuningId": "drop-d",
			"timeSignature": {"numerator": 2, "denominator": 2},
			"sections": [
				{
					"id": "intro",
					"name": "Intro",
					"measures": [
						{
							"chord": "D5",
							"beats": [
								{"duration": 8, "notes": [{"string": 6, "fret": 0, "technique": "pm"}, {"string": 4, "fret": 0, "technique": "h"}]}
							]
						}
					]
				}
			]
		}` + "\n```"

		respObj := map[string]any{
			"id":   "msg_test_01",
			"type": "message",
			"content": []map[string]any{
				{"type": "text", "text": payload},
			},
			"usage": map[string]any{
				"input_tokens":  2000,
				"output_tokens": 500,
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(respObj)
	}))
	defer mockServer.Close()

	origBase := claudeAPIBaseURL
	claudeAPIBaseURL = mockServer.URL
	defer func() { claudeAPIBaseURL = origBase }()

	var progressCount int32
	song, err := TranscribePDFWithProviderWithProgress(
		context.Background(),
		"claude",
		"sk-ant-test-key",
		"claude-sonnet-4-6",
		srcPDF,
		model.SongbookTOCEntry{Title: "Claude Fingerstyle", Artist: "Anthropic Trio"},
		func(p OMRProgress) {
			atomic.AddInt32(&progressCount, 1)
		},
	)
	if err != nil {
		t.Fatalf("TranscribePDFWithProviderWithProgress(claude): %v", err)
	}
	if got := atomic.LoadInt32(&calls); got != 2 {
		t.Fatalf("expected 2 claude calls for 2 pages, got %d", got)
	}
	if atomic.LoadInt32(&progressCount) < 3 {
		t.Fatalf("expected progress callbacks to fire")
	}
	if song.KeySignature != "D" || song.Tempo != 108 || song.Tuning.ID != "drop-d" {
		t.Fatalf("unexpected metadata: key=%q tempo=%v tuning=%q", song.KeySignature, song.Tempo, song.Tuning.ID)
	}
	if song.TimeSignature.Numerator != 4 || song.TimeSignature.Denominator != 4 {
		t.Fatalf("expected 2/2 normalized to 4/4, got %d/%d", song.TimeSignature.Numerator, song.TimeSignature.Denominator)
	}
	if len(song.Sections) != 1 || len(song.Sections[0].Measures) != 2 {
		t.Fatalf("expected 1 merged Intro section with 2 measures, got %+v", song.Sections)
	}
	notes := song.Sections[0].Measures[0].Beats[0].Notes
	if len(notes) != 2 || notes[0].Technique != "pm" || notes[1].Technique != "h" {
		t.Fatalf("expected normalized techniques pm/h, got %+v", notes)
	}
	if song.TranscriptionUsage == nil || song.TranscriptionUsage.Model != "claude-sonnet-4-6" || song.TranscriptionUsage.InputTokens != 4000 || song.TranscriptionUsage.OutputTokens != 1000 || song.TranscriptionUsage.TotalTokens != 5000 {
		t.Fatalf("unexpected claude usage: %+v", song.TranscriptionUsage)
	}
	// Cost check: 4000 in @ $3/M ($0.012) + 1000 out @ $15/M ($0.015) = $0.027
	if song.TranscriptionUsage.EstimatedCostUSD != 0.027 {
		t.Fatalf("claude cost=%.6f, want 0.027", song.TranscriptionUsage.EstimatedCostUSD)
	}
}

func TestTranscribePDFWithOpenAIMock(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}

	dir := t.TempDir()
	srcPDF := filepath.Join(dir, "openai_song.pdf")
	if err := os.WriteFile(srcPDF, buildMinimalMultiPagePDF(2), 0o644); err != nil {
		t.Fatalf("write pdf: %v", err)
	}

	var calls int32
	mockServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("unexpected openai path: %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer sk-openai-test-key" {
			t.Errorf("missing or wrong Authorization header: %q", r.Header.Get("Authorization"))
		}

		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode openai request: %v", err)
		}
		if body["model"] != "gpt-4.1" {
			t.Errorf("unexpected model: %v", body["model"])
		}

		payload := `{
			"keySignature": "A",
			"tempo": 120,
			"tuningId": "e-standard",
			"timeSignature": {"numerator": 4, "denominator": 4},
			"sections": [
				{
					"id": "verse",
					"name": "Verse 1",
					"measures": [
						{
							"chord": "A",
							"beats": [
								{"duration": 4, "notes": [{"string": 5, "fret": 0, "technique": "lr"}, {"string": 3, "fret": 12, "technique": "harmonic"}]}
							]
						}
					]
				}
			]
		}`

		respObj := map[string]any{
			"id": "chatcmpl_test_01",
			"choices": []map[string]any{
				{
					"index": 0,
					"message": map[string]any{
						"role":    "assistant",
						"content": payload,
					},
				},
			},
			"usage": map[string]any{
				"prompt_tokens":     5000,
				"completion_tokens": 1000,
				"total_tokens":      6000,
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(respObj)
	}))
	defer mockServer.Close()

	origBase := openaiAPIBaseURL
	openaiAPIBaseURL = mockServer.URL
	defer func() { openaiAPIBaseURL = origBase }()

	song, err := TranscribePDFWithProviderWithProgress(
		context.Background(),
		"openai",
		"sk-openai-test-key",
		"gpt-4.1",
		srcPDF,
		model.SongbookTOCEntry{Title: "OpenAI Groove", Artist: "GPT Band"},
		nil,
	)
	if err != nil {
		t.Fatalf("TranscribePDFWithProviderWithProgress(openai): %v", err)
	}
	if got := atomic.LoadInt32(&calls); got != 2 {
		t.Fatalf("expected 2 openai calls for 2 pages, got %d", got)
	}
	if song.KeySignature != "A" || song.Tempo != 120 {
		t.Fatalf("unexpected metadata: key=%q tempo=%v", song.KeySignature, song.Tempo)
	}
	notes := song.Sections[0].Measures[0].Beats[0].Notes
	if len(notes) != 2 || notes[0].Technique != "lr" || notes[1].Technique != "nh" {
		t.Fatalf("expected normalized techniques lr/nh, got %+v", notes)
	}
	if song.TranscriptionUsage == nil || song.TranscriptionUsage.Model != "gpt-4.1" || song.TranscriptionUsage.TotalTokens != 12000 {
		t.Fatalf("unexpected openai usage: %+v", song.TranscriptionUsage)
	}
	// Cost check: 10000 in @ $2/M ($0.020) + 2000 out @ $8/M ($0.016) = $0.036
	if song.TranscriptionUsage.EstimatedCostUSD != 0.036 {
		t.Fatalf("openai cost=%.6f, want 0.036", song.TranscriptionUsage.EstimatedCostUSD)
	}
}

func TestEstimateProviderCostUSD(t *testing.T) {
	if got := EstimateProviderCostUSD("claude", "claude-opus-4-6", 1_000_000, 1_000_000); got != 90.0 {
		t.Fatalf("claude-opus-4-6 cost=%v, want 90", got)
	}
	if got := EstimateProviderCostUSD("claude", "claude-haiku-4-5", 1_000_000, 1_000_000); got != 4.8 {
		t.Fatalf("claude-haiku-4-5 cost=%v, want 4.8", got)
	}
	if got := EstimateProviderCostUSD("openai", "gpt-4o", 1_000_000, 1_000_000); got != 12.5 {
		t.Fatalf("gpt-4o cost=%v, want 12.5", got)
	}
	if got := EstimateProviderCostUSD("openai", "gpt-4.1-mini", 1_000_000, 1_000_000); got != 2.0 {
		t.Fatalf("gpt-4.1-mini cost=%v, want 2.0", got)
	}
}

func TestUsableEntriesStayInsideTheBook(t *testing.T) {
	got := usableEntries([]model.SongbookTOCEntry{
		{Title: "First", StartPage: 0, EndPage: 4},
		{Title: " ", StartPage: 5, EndPage: 6},
		{Title: "Last", StartPage: 18, EndPage: 40},
	}, 20)
	want := []model.SongbookTOCEntry{{Title: "First", StartPage: 1, EndPage: 4}, {Title: "Last", StartPage: 18, EndPage: 20}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
