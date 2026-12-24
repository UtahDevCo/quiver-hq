package pdfomr

import (
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestPageEstimateFollowsRecordedUsage(t *testing.T) {
	near := func(got, want float64) bool { return math.Abs(got-want) < 0.0001 }

	if cost, measured := EstimatePageCostUSD("gemini-4-hydrogen", 5, 1, 1); measured || !near(cost, 0.0668) {
		t.Fatalf("too few pages: %v %v", cost, measured)
	}
	if cost, measured := EstimatePageCostUSD("gemini-4-hydrogen", 18, 191257, 392837); !measured || !near(cost, 0.1796) {
		t.Fatalf("recorded usage: %v %v", cost, measured)
	}
	if cost, _ := EstimatePageCostUSD("claude-opus-4-6", 10, 1_000_000, 1_000_000); !near(cost, 3) {
		t.Fatalf("claude price: %v", cost)
	}
}

func TestFlashPriceRisesInJanuary(t *testing.T) {
	before := geminiCostAt(flash38PriceRise.Add(-time.Second), "gemini-3.8-flash", 1_000_000, 1_000_000)
	after := geminiCostAt(flash38PriceRise, "gemini-3.8-flash", 1_000_000, 1_000_000)
	if before != 4.5 || after != 9 {
		t.Fatalf("before %v, after %v", before, after)
	}
}

func TestFailedRunKeepsWhatItCost(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"not json"}]}],"usage":{"total_input_tokens":1000,"total_output_tokens":400,"total_thought_tokens":100}}`)
	}))
	defer provider.Close()
	original := geminiAPIBaseURL
	geminiAPIBaseURL = provider.URL
	defer func() { geminiAPIBaseURL = original }()

	src := filepath.Join(t.TempDir(), "song.pdf")
	if err := os.WriteFile(src, buildMinimalMultiPagePDF(2), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := TranscribePDFWithGemini(context.Background(), "key", "gemini-4-hydrogen", src, model.SongbookTOCEntry{Title: "Song"})
	var failed *FailedRunError
	if !errors.As(err, &failed) {
		t.Fatalf("expected a failed run, got %v", err)
	}
	// Two pages, each asked twice.
	if failed.Usage.InputTokens != 4000 || failed.Usage.OutputTokens != 2000 || failed.Usage.EstimatedCostUSD != 0.021 {
		t.Fatalf("usage: %+v", failed.Usage)
	}
}
