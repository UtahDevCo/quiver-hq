package pdfomr

import (
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// Averages over 18 pages of a fingerstyle songbook read by gemini-4-hydrogen in December
// 2026. Output includes thinking tokens, which are most of the cost.
const (
	typicalInputTokensPerPage  = 10_600
	typicalOutputTokensPerPage = 21_800
)

// Fewer pages than this say more about one song than about the next.
const minMeasuredPages = 10

// FailedRunError is a transcription that failed after the provider had charged for some of it.
type FailedRunError struct {
	Usage *model.TranscriptionUsage
	Err   error
}

func (e *FailedRunError) Error() string { return e.Err.Error() }
func (e *FailedRunError) Unwrap() error { return e.Err }

// EstimatePageCostUSD predicts the price of one page from what earlier pages used, or from
// typical usage until there are enough of them.
func EstimatePageCostUSD(modelName string, pages, inputTokens, outputTokens int) (cost float64, measured bool) {
	provider := "gemini"
	switch lower := strings.ToLower(modelName); {
	case strings.Contains(lower, "claude"):
		provider = "claude"
	case strings.Contains(lower, "gpt"):
		provider = "openai"
	}
	if pages < minMeasuredPages {
		return EstimateProviderCostUSD(provider, modelName, typicalInputTokensPerPage, typicalOutputTokensPerPage), false
	}
	return EstimateProviderCostUSD(provider, modelName, inputTokens, outputTokens) / float64(pages), true
}
