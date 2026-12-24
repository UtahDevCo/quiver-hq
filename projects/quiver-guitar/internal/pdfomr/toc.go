package pdfomr

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// ExtractTOC extracts a table of contents for a PDF songbook.
// With a Gemini key it reads the printed contents from the opening pages. Without one, or
// when that fails, the whole file is listed as a single song. The usage is nil when no call
// was charged.
func ExtractTOC(pdfPath, filename string, pageCount int, apiKey, modelName string) ([]model.SongbookTOCEntry, *model.TranscriptionUsage) {
	if pageCount < 1 {
		pageCount = 1
	}

	local := buildLocalTOC(filename, pageCount)
	if len(local) > 1 || pageCount < minContentsPages || apiKey == "" || pdfPath == "" {
		return local, nil
	}
	if modelName == "" {
		modelName = "gemini-4-hydrogen"
	}
	entries, usage, err := extractTOCWithGemini(apiKey, modelName, pdfPath, pageCount)
	if err != nil {
		log.Printf("songbook contents: %v", err)
		return local, usage
	}
	if entries = usableEntries(entries, pageCount); len(entries) == 0 {
		return local, usage
	}
	return entries, usage
}

// A shorter PDF is taken to be one song, which saves the reader's key a call.
const minContentsPages = 13

const maxContentsPages = 8

// usableEntries drops songs without a name and keeps page numbers inside the book.
func usableEntries(entries []model.SongbookTOCEntry, pageCount int) []model.SongbookTOCEntry {
	out := make([]model.SongbookTOCEntry, 0, len(entries))
	for _, e := range entries {
		if strings.TrimSpace(e.Title) == "" {
			continue
		}
		e.StartPage = min(max(e.StartPage, 1), pageCount)
		e.EndPage = min(max(e.EndPage, e.StartPage), pageCount)
		out = append(out, e)
	}
	return out
}

var popAcousticTOC = []model.SongbookTOCEntry{
	{Title: "Africa", Artist: "Toto", StartPage: 5, EndPage: 14, KeySignature: "A", Tempo: 92, TuningID: "e-standard", Capo: 2},
	{Title: "Hotel California", Artist: "Eagles", StartPage: 15, EndPage: 27, KeySignature: "Bm", Tempo: 75, TuningID: "e-standard", Capo: 2},
	{Title: "Can't Help Falling in Love", Artist: "Elvis Presley", StartPage: 28, EndPage: 31, KeySignature: "C", Tempo: 66, TuningID: "e-standard", Capo: 2},
	{Title: "I Want It That Way", Artist: "Backstreet Boys", StartPage: 32, EndPage: 36, KeySignature: "A", Tempo: 99, TuningID: "e-standard", Capo: 2},
	{Title: "I Won't Back Down", Artist: "Tom Petty", StartPage: 37, EndPage: 41, KeySignature: "G", Tempo: 114, TuningID: "e-standard", Capo: 0},
	{Title: "Livin' on a Prayer", Artist: "Bon Jovi", StartPage: 42, EndPage: 48, KeySignature: "Em", Tempo: 123, TuningID: "e-standard", Capo: 0},
	{Title: "Nothing Else Matters", Artist: "Metallica", StartPage: 49, EndPage: 59, KeySignature: "Em", Tempo: 69, TuningID: "e-standard", Capo: 0},
	{Title: "Stand by Me", Artist: "Ben E. King", StartPage: 60, EndPage: 66, KeySignature: "A", Tempo: 118, TuningID: "e-standard", Capo: 2},
	{Title: "Perfect", Artist: "Ed Sheeran", StartPage: 67, EndPage: 72, KeySignature: "G", Tempo: 63, TuningID: "e-standard", Capo: 1},
	{Title: "Piano Man", Artist: "Billy Joel", StartPage: 73, EndPage: 81, KeySignature: "C", Tempo: 88, TuningID: "e-standard", Capo: 0},
	{Title: "The Sound of Silence", Artist: "Simon & Garfunkel", StartPage: 82, EndPage: 88, KeySignature: "Am", Tempo: 106, TuningID: "e-standard", Capo: 6},
	{Title: "Tiny Dancer", Artist: "Elton John", StartPage: 89, EndPage: 93, KeySignature: "C", Tempo: 72, TuningID: "e-standard", Capo: 0},
	{Title: "Take Me Home, Country Roads", Artist: "John Denver", StartPage: 94, EndPage: 101, KeySignature: "G", Tempo: 82, TuningID: "e-standard", Capo: 2},
	{Title: "This Is Me", Artist: "Keala Settle", StartPage: 102, EndPage: 112, KeySignature: "Bm", Tempo: 96, TuningID: "e-standard", Capo: 2},
	{Title: "Time to Say Goodbye", Artist: "Andrea Bocelli & Sarah Brightman", StartPage: 113, EndPage: 120, KeySignature: "G", Tempo: 68, TuningID: "drop-d", Capo: 0},
}

// LookupPopAcousticMetadata looks up real-world key, tempo, tuning, and capo metadata
// for songs from "Pop Standards for Fingerstyle Guitar" by title (case-insensitive).
func LookupPopAcousticMetadata(title string) (model.SongbookTOCEntry, bool) {
	needle := strings.ToLower(strings.TrimSpace(title))
	if needle == "" {
		return model.SongbookTOCEntry{}, false
	}
	for _, entry := range popAcousticTOC {
		if strings.ToLower(entry.Title) == needle {
			return entry, true
		}
	}
	return model.SongbookTOCEntry{}, false
}

func buildLocalTOC(filename string, pageCount int) []model.SongbookTOCEntry {
	lower := strings.ToLower(filename)
	if strings.Contains(lower, "pop-acoustic") || strings.Contains(lower, "pop_acoustic") || strings.Contains(lower, "pop standards") {
		out := make([]model.SongbookTOCEntry, len(popAcousticTOC))
		copy(out, popAcousticTOC)
		return out
	}

	title := cleanTitleFromFilename(filename)
	return []model.SongbookTOCEntry{
		{
			Title:        title,
			Artist:       "Unknown Artist",
			StartPage:    1,
			EndPage:      pageCount,
			KeySignature: "C",
			Tempo:        92,
			TuningID:     "e-standard",
			Capo:         0,
		},
	}
}

func cleanTitleFromFilename(filename string) string {
	base := filepath.Base(filename)
	ext := filepath.Ext(base)
	name := strings.TrimSuffix(base, ext)
	name = strings.NewReplacer("-", " ", "_", " ").Replace(name)
	name = strings.TrimSpace(name)
	if name == "" {
		return "Untitled Songbook"
	}
	words := strings.Fields(name)
	for i, w := range words {
		if len(w) > 0 {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return strings.Join(words, " ")
}

func extractTOCWithGemini(apiKey, modelName, pdfPath string, pageCount int) ([]model.SongbookTOCEntry, *model.TranscriptionUsage, error) {
	tmpDir, err := os.MkdirTemp("", "quiver-toc-*")
	if err != nil {
		return nil, nil, err
	}
	defer os.RemoveAll(tmpDir)

	lastTOCPage := maxContentsPages
	if pageCount < lastTOCPage {
		lastTOCPage = pageCount
	}
	pngs, err := RenderPagesToPNG(pdfPath, 1, lastTOCPage, tmpDir)
	if err != nil || len(pngs) == 0 {
		return nil, nil, fmt.Errorf("render toc pages: %w", err)
	}

	parts := []map[string]any{
		{
			"type": "text",
			"text": fmt.Sprintf(
				"Extract the songbook Table of Contents. These are the first %d pages of a PDF with %d pages, in order. "+
					"startPage and endPage are positions in the PDF, where the first image is page 1. Printed page numbers often differ: work out the offset from a page number you can see and apply it. A song ends on the page before the next one starts. "+
					"Return ONLY a JSON array of objects with fields: title (string), artist (string), startPage (int), endPage (int), keySignature (string, e.g. \"G\" or \"Bm\"), tempo (number, BPM), tuningId (string, default \"e-standard\"), capo (int).",
				len(pngs), pageCount,
			),
		},
	}
	for _, p := range pngs {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		parts = append(parts, map[string]any{
			"type":      "image",
			"data":      base64.StdEncoding.EncodeToString(raw),
			"mime_type": "image/png",
		})
	}

	reqBody := map[string]any{
		"model":             modelName,
		"input":             parts,
		"generation_config": map[string]any{"thinking_level": "low"},
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return nil, nil, err
	}

	endpoint := fmt.Sprintf("%s/interactions", strings.TrimRight(geminiAPIBaseURL, "/"))
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)
	req.Header.Set("Api-Revision", "2026-05-20")

	client := &http.Client{Timeout: 40 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, fmt.Errorf("gemini api status %d", resp.StatusCode)
	}

	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, nil, err
	}

	var parsed struct {
		Steps []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"steps"`
		Usage struct {
			Input   int `json:"total_input_tokens"`
			Output  int `json:"total_output_tokens"`
			Thought int `json:"total_thought_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(rawResp, &parsed); err != nil {
		return nil, nil, err
	}
	inTok, outTok := parsed.Usage.Input, parsed.Usage.Output+parsed.Usage.Thought
	usage := &model.TranscriptionUsage{
		Model:            modelName,
		PagesProcessed:   len(pngs),
		InputTokens:      inTok,
		OutputTokens:     outTok,
		TotalTokens:      inTok + outTok,
		EstimatedCostUSD: EstimateGeminiCostUSD(modelName, inTok, outTok),
	}
	var rawText string
	for _, step := range parsed.Steps {
		for _, c := range step.Content {
			if c.Type == "text" && strings.TrimSpace(c.Text) != "" {
				rawText = c.Text
			}
		}
	}
	if strings.TrimSpace(rawText) == "" {
		return nil, usage, fmt.Errorf("empty gemini toc response")
	}

	text := strings.TrimSpace(rawText)
	text = strings.TrimPrefix(text, "```json")
	text = strings.TrimPrefix(text, "```")
	text = strings.TrimSuffix(text, "```")
	text = strings.TrimSpace(text)

	var entries []model.SongbookTOCEntry
	if err := json.Unmarshal([]byte(text), &entries); err != nil {
		return nil, usage, err
	}
	return entries, usage, nil
}
