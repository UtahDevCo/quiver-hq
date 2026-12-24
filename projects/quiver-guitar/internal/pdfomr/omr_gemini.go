package pdfomr

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

var geminiAPIBaseURL = "https://generativelanguage.googleapis.com/v1beta"

type geminiBatchUsage struct {
	InputTokens  int
	OutputTokens int
	TotalTokens  int
}

// EstimateGeminiCostUSD computes the estimated USD cost for a Gemini API call
// using published per-1M-token rates (output includes thinking tokens).
func EstimateGeminiCostUSD(modelName string, inputTokens, outputTokens int) float64 {
	return geminiCostAt(time.Now(), modelName, inputTokens, outputTokens)
}

// Google has announced that Gemini 3.8 Flash doubles in price on this date.
var flash38PriceRise = time.Date(2027, time.January, 1, 0, 0, 0, 0, time.UTC)

func geminiCostAt(at time.Time, modelName string, inputTokens, outputTokens int) float64 {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	var inPerM, outPerM float64
	switch {
	case strings.Contains(lower, "4-carbon") || strings.Contains(lower, "4-argon"):
		inPerM, outPerM = 4.00, 20.00
	case strings.Contains(lower, "4-neon"):
		inPerM, outPerM = 3.00, 15.00
	case strings.Contains(lower, "4-hydrogen"):
		inPerM, outPerM = 1.50, 7.50
	case strings.Contains(lower, "3.8-flash") || strings.Contains(lower, "3.7-flash") || strings.Contains(lower, "3.6-flash"):
		inPerM, outPerM = 0.75, 3.75
		if strings.Contains(lower, "3.8-flash") && !at.Before(flash38PriceRise) {
			inPerM, outPerM = 1.50, 7.50
		}
	case strings.Contains(lower, "flash-lite"):
		inPerM, outPerM = 0.10, 0.40
	default:
		// gemini-4-hydrogen default pricing
		inPerM, outPerM = 1.50, 7.50
	}
	cost := (float64(inputTokens)/1_000_000.0)*inPerM + (float64(outputTokens)/1_000_000.0)*outPerM
	return float64(int(cost*1_000_000+0.5)) / 1_000_000.0
}

// flexInt unmarshals JSON numbers or strings like "4", "(4)", "<12>", or "X" safely.
// Non-numeric guitar symbols like "X" (dead/percussive note) decode to -1 so callers can skip them.
type flexInt int

func (f *flexInt) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	if s == "" || s == "null" {
		*f = -1
		return nil
	}
	if n, err := strconv.Atoi(s); err == nil {
		*f = flexInt(n)
		return nil
	}
	if fl, err := strconv.ParseFloat(s, 64); err == nil {
		*f = flexInt(int(fl + 0.5))
		return nil
	}
	var str string
	if err := json.Unmarshal(b, &str); err == nil {
		cleaned := strings.TrimSpace(str)
		cleaned = strings.Trim(cleaned, "()<>[]{} ")
		if n, err := strconv.Atoi(cleaned); err == nil {
			*f = flexInt(n)
			return nil
		}
		// Extract leading digits if present (e.g. "12h", "4p", "7/")
		digits := ""
		for _, ch := range cleaned {
			if ch >= '0' && ch <= '9' {
				digits += string(ch)
			} else if len(digits) > 0 {
				break
			}
		}
		if digits != "" {
			if n, err := strconv.Atoi(digits); err == nil {
				*f = flexInt(n)
				return nil
			}
		}
		*f = -1
		return nil
	}
	*f = -1
	return nil
}

type geminiOMRNote struct {
	String    flexInt `json:"string"`
	Fret      flexInt `json:"fret"`
	Finger    flexInt `json:"finger,omitempty"`
	Technique string  `json:"technique,omitempty"`
}

type geminiOMRBeat struct {
	Duration flexInt         `json:"duration"`
	Dotted   bool            `json:"dotted,omitempty"`
	Chord    string          `json:"chord,omitempty"`
	Lyric    string          `json:"lyric,omitempty"`
	Strum    string          `json:"strum,omitempty"`
	Notes    []geminiOMRNote `json:"notes"`
}

type geminiOMRMeasure struct {
	Chord        string          `json:"chord,omitempty"`
	StrumPattern string          `json:"strumPattern,omitempty"`
	Beats        []geminiOMRBeat `json:"beats"`
}

type geminiOMRSection struct {
	ID       string             `json:"id,omitempty"`
	Name     string             `json:"name"`
	Measures []geminiOMRMeasure `json:"measures"`
}

type geminiOMRTimeSignature struct {
	Numerator   flexInt `json:"numerator"`
	Denominator flexInt `json:"denominator"`
}

type geminiOMRPayload struct {
	KeySignature  string                  `json:"keySignature,omitempty"`
	Tempo         float64                 `json:"tempo,omitempty"`
	Capo          *flexInt                `json:"capo,omitempty"`
	TuningID      string                  `json:"tuningId,omitempty"`
	TimeSignature *geminiOMRTimeSignature `json:"timeSignature,omitempty"`
	Sections      []geminiOMRSection      `json:"sections"`
}

// OMRProgress reports real-time progress during PDF transcription.
type OMRProgress struct {
	SongID          string  `json:"songId,omitempty"`
	SongTitle       string  `json:"songTitle,omitempty"`
	Status          string  `json:"status"` // "idle" | "rendering" | "slicing" | "transcribing" | "saving" | "done" | "error"
	StageLabel      string  `json:"stageLabel"`
	CompletedStrips int     `json:"completedStrips"`
	TotalStrips     int     `json:"totalStrips"`
	TotalPages      int     `json:"totalPages"`
	Percent         int     `json:"percent"`
	MeasureCount    int     `json:"measureCount,omitempty"`
	Model           string  `json:"model,omitempty"`
	TokensSoFar     int     `json:"tokensSoFar,omitempty"`
	CostSoFarUSD    float64 `json:"costSoFarUsd,omitempty"`
	Error           string  `json:"error,omitempty"`
}

// TranscribePDFWithGemini renders pages of a focused song PDF at 200 DPI, slices
// each page into individual musical system strips, and transcribes them in parallel
// via the Gemini Interactions API into a complete SongAST.
func TranscribePDFWithGemini(
	ctx context.Context,
	apiKey, modelName, pdfPath string,
	entry model.SongbookTOCEntry,
) (*model.SongAST, error) {
	return TranscribePDFWithProviderWithProgress(ctx, "gemini", apiKey, modelName, pdfPath, entry, nil)
}

// TranscribePDFWithGeminiWithProgress runs TranscribePDFWithGemini while invoking
// onProgress (if non-nil) at each stage and after every completed system strip.
func TranscribePDFWithGeminiWithProgress(
	ctx context.Context,
	apiKey, modelName, pdfPath string,
	entry model.SongbookTOCEntry,
	onProgress func(OMRProgress),
) (*model.SongAST, error) {
	return TranscribePDFWithProviderWithProgress(ctx, "gemini", apiKey, modelName, pdfPath, entry, onProgress)
}

func callGeminiVisionStrip(
	ctx context.Context,
	client *http.Client,
	apiKey, modelName string,
	pngPath string,
	entry model.SongbookTOCEntry,
	pageNum, totalPages, stripNum, stripCnt int,
	isStrip bool,
) (*geminiOMRPayload, geminiBatchUsage, error) {
	promptText := buildOMRStripPrompt(entry, pageNum, totalPages, stripNum, stripCnt, isStrip)

	raw, err := os.ReadFile(pngPath)
	if err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("read strip png %s: %w", pngPath, err)
	}

	reqBody := map[string]any{
		"model": modelName,
		"input": []map[string]any{
			{"type": "text", "text": promptText},
			{
				"type":      "image",
				"data":      base64.StdEncoding.EncodeToString(raw),
				"mime_type": "image/png",
			},
		},
		"response_format": map[string]any{
			"type":      "text",
			"mime_type": "application/json",
			"schema":    omrResponseJSONSchema(),
		},
		"generation_config": map[string]any{
			"thinking_level": "medium",
		},
	}
	payloadBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}

	endpoint := fmt.Sprintf("%s/interactions", strings.TrimRight(geminiAPIBaseURL, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payloadBytes))
	if err != nil {
		return nil, geminiBatchUsage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)
	req.Header.Set("Api-Revision", "2026-05-20")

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
		snippet := strings.TrimSpace(string(rawResp))
		if len(snippet) > 300 {
			snippet = snippet[:300] + "..."
		}
		return nil, geminiBatchUsage{}, fmt.Errorf("gemini api status %d: %s", resp.StatusCode, snippet)
	}

	var envelope struct {
		Steps []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"steps"`
		Usage struct {
			TotalInputTokens   int `json:"total_input_tokens"`
			TotalOutputTokens  int `json:"total_output_tokens"`
			TotalThoughtTokens int `json:"total_thought_tokens"`
			TotalTokens        int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(rawResp, &envelope); err != nil {
		return nil, geminiBatchUsage{}, fmt.Errorf("decode gemini envelope: %w", err)
	}

	var rawText string
	for _, step := range envelope.Steps {
		for _, c := range step.Content {
			if c.Type == "text" && strings.TrimSpace(c.Text) != "" {
				rawText = c.Text
			}
		}
	}
	if strings.TrimSpace(rawText) == "" {
		return nil, geminiBatchUsage{}, errors.New("empty gemini interaction output")
	}

	inTok := envelope.Usage.TotalInputTokens
	outTok := envelope.Usage.TotalOutputTokens + envelope.Usage.TotalThoughtTokens
	totTok := envelope.Usage.TotalTokens
	if totTok == 0 {
		totTok = inTok + outTok
	}
	usage := geminiBatchUsage{
		InputTokens:  inTok,
		OutputTokens: outTok,
		TotalTokens:  totTok,
	}

	out, err := parseOMRJSONText(rawText)
	if err != nil {
		return nil, usage, fmt.Errorf("decode gemini omr json: %w", err)
	}
	return out, usage, nil
}

func omrResponseJSONSchema() map[string]any {
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"keySignature": map[string]any{"type": "string"},
			"tempo":        map[string]any{"type": "number"},
			"capo":         map[string]any{"type": "integer"},
			"tuningId":     map[string]any{"type": "string"},
			"timeSignature": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"numerator":   map[string]any{"type": "integer"},
					"denominator": map[string]any{"type": "integer"},
				},
			},
			"sections": map[string]any{
				"type": "array",
				"items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"id":   map[string]any{"type": "string"},
						"name": map[string]any{"type": "string"},
						"measures": map[string]any{
							"type": "array",
							"items": map[string]any{
								"type": "object",
								"properties": map[string]any{
									"chord":        map[string]any{"type": "string"},
									"strumPattern": map[string]any{"type": "string"},
									"beats": map[string]any{
										"type": "array",
										"items": map[string]any{
											"type": "object",
											"properties": map[string]any{
												"duration": map[string]any{"type": "integer"},
												"dotted":   map[string]any{"type": "boolean"},
												"chord":    map[string]any{"type": "string"},
												"lyric":    map[string]any{"type": "string"},
												"notes": map[string]any{
													"type": "array",
													"items": map[string]any{
														"type": "object",
														"properties": map[string]any{
															"string":    map[string]any{"type": "integer"},
															"fret":      map[string]any{"type": "integer"},
															"finger":    map[string]any{"type": "integer"},
															"technique": map[string]any{"type": "string"},
														},
														"required": []string{"string", "fret"},
													},
												},
											},
											"required": []string{"duration", "notes"},
										},
									},
								},
								"required": []string{"beats"},
							},
						},
					},
					"required": []string{"measures"},
				},
			},
		},
		"required": []string{"sections"},
	}
}

func stitchAndNormalizeSections(rawSections []geminiOMRSection, tuningStrings []int) ([]model.Section, int) {
	if len(tuningStrings) != 6 {
		tuningStrings = model.StandardTunings["e-standard"].Strings
	}

	var sections []model.Section
	measureIdx := 0

	for _, rs := range rawSections {
		if len(rs.Measures) == 0 {
			continue
		}
		secName := strings.TrimSpace(rs.Name)
		if secName == "" {
			if len(sections) > 0 {
				secName = sections[len(sections)-1].Name
			} else {
				secName = "Section 1"
			}
		}

		normalizedMeasures := make([]model.Measure, 0, len(rs.Measures))
		for _, rm := range rs.Measures {
			beats := make([]model.Beat, 0, len(rm.Beats))
			for _, rb := range rm.Beats {
				notes := make([]model.Note, 0, len(rb.Notes))
				for _, rn := range rb.Notes {
					strNum := int(rn.String)
					fretNum := int(rn.Fret)
					tech := normalizeTechnique(rn.Technique)
					if strNum < 1 || strNum > 6 {
						continue
					}
					if fretNum < 0 {
						if tech == "x" {
							fretNum = 0
						} else {
							continue
						}
					}
					if fretNum > 24 {
						continue
					}
					finger := int(rn.Finger)
					if finger < 0 || finger > 4 {
						finger = 0
					}
					midi := tuningStrings[6-strNum] + fretNum
					notes = append(notes, model.Note{
						String:    strNum,
						Fret:      fretNum,
						Finger:    finger,
						MIDI:      midi,
						Technique: tech,
					})
				}
				beats = append(beats, model.Beat{
					Duration: normalizeDuration(int(rb.Duration)),
					Dotted:   rb.Dotted,
					Chord:    strings.TrimSpace(rb.Chord),
					Lyric:    strings.TrimSpace(rb.Lyric),
					Strum:    strings.TrimSpace(rb.Strum),
					Notes:    notes,
				})
			}
			if len(beats) == 0 {
				beats = []model.Beat{{Duration: 4, Notes: []model.Note{}}}
			}
			chord := strings.TrimSpace(rm.Chord)
			if chord == "" && len(beats) > 0 && beats[0].Chord != "" {
				chord = beats[0].Chord
			}
			normalizedMeasures = append(normalizedMeasures, model.Measure{
				Index:        measureIdx,
				Chord:        chord,
				StrumPattern: strings.TrimSpace(rm.StrumPattern),
				Beats:        beats,
			})
			measureIdx++
		}

		// Merge with previous section if consecutive batches share the same section name.
		if len(sections) > 0 && strings.EqualFold(sections[len(sections)-1].Name, secName) {
			sections[len(sections)-1].Measures = append(sections[len(sections)-1].Measures, normalizedMeasures...)
			continue
		}

		secID := strings.TrimSpace(rs.ID)
		if secID == "" {
			secID = fmt.Sprintf("section-%d", len(sections)+1)
		}
		// Ensure unique section IDs across stitched batches.
		for _, existing := range sections {
			if existing.ID == secID {
				secID = fmt.Sprintf("%s-%d", secID, len(sections)+1)
				break
			}
		}

		sections = append(sections, model.Section{
			ID:       secID,
			Name:     secName,
			Measures: normalizedMeasures,
		})
	}

	return sections, measureIdx
}

func normalizeDuration(d int) int {
	switch d {
	case 1, 2, 4, 8, 16:
		return d
	}
	if d <= 0 {
		return 4
	}
	if d < 2 {
		return 1
	}
	if d < 3 {
		return 2
	}
	if d < 6 {
		return 4
	}
	if d < 12 {
		return 8
	}
	return 16
}

func normalizeTuningID(raw string) string {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if cleaned == "" {
		return ""
	}
	if _, ok := model.StandardTunings[cleaned]; ok {
		return cleaned
	}
	switch {
	case strings.Contains(cleaned, "drop d") && !strings.Contains(cleaned, "db"):
		return "drop-d"
	case strings.Contains(cleaned, "drop db") || strings.Contains(cleaned, "drop c#"):
		return "drop-db"
	case strings.Contains(cleaned, "eb") || strings.Contains(cleaned, "half step"):
		return "eb-standard"
	case strings.Contains(cleaned, "dadgad"):
		return "dadgad"
	case strings.Contains(cleaned, "open g"):
		return "open-g"
	case strings.Contains(cleaned, "open d"):
		return "open-d"
	case strings.Contains(cleaned, "standard"):
		return "e-standard"
	default:
		return ""
	}
}

func normalizeTechnique(raw string) string {
	t := strings.ToLower(strings.TrimSpace(raw))
	switch t {
	case "h", "ho", "hammer", "hammer-on", "hammeron":
		return "h"
	case "p", "po", "pull", "pull-off", "pulloff":
		return "p"
	case "s", "sl", "slide", "legato-slide", "shift-slide":
		return "s"
	case "b", "bend":
		return "b"
	case "nh", "harm", "harmonic", "natural-harmonic":
		return "nh"
	case "pm", "palm-mute", "palmmute":
		return "pm"
	case "lr", "let-ring", "letring":
		return "lr"
	case "t", "tie", "tied":
		return "t"
	case "x", "dead", "mute", "muted", "percussive":
		return "x"
	default:
		return ""
	}
}

func pluralize(n int, singular, plural string) string {
	if n == 1 {
		return singular
	}
	return plural
}
