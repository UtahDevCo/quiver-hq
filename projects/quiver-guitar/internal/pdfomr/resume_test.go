package pdfomr

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

type memoryLines struct {
	mu   sync.Mutex
	kept map[string][]byte
}

func (m *memoryLines) LoadLine(_ context.Context, key string) ([]byte, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	raw, ok := m.kept[key]
	return raw, ok
}

func (m *memoryLines) SaveLine(_ context.Context, key string, payload []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.kept[key] = payload
	return nil
}

func TestTranscriptionCarriesOnFromTheLinesItRead(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	onPage := regexp.MustCompile(`on page (\d+) of 5`)
	var mu sync.Mutex
	asked := map[string]int{}
	limited := true
	refused := make(chan struct{})
	var once sync.Once
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		page := onPage.FindStringSubmatch(string(body))[1]
		mu.Lock()
		asked[page]++
		refuse := limited && page > "3"
		mu.Unlock()
		if refuse {
			defer once.Do(func() { close(refused) })
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":{"message":"limit: 20 requests per day on Free Tier"}}`)
			return
		}
		// Pages already sent when the limit is reached are still answered, and count.
		<-refused
		time.Sleep(50 * time.Millisecond)
		_, _ = fmt.Fprintf(w, `{"steps":[{"content":[{"type":"text","text":"{\"sections\":[{\"measures\":[[\"1 1/%s\"]]}]}"}]}],"usage":{"total_input_tokens":10}}`, page)
	}))
	defer provider.Close()
	t.Setenv("GEMINI_API_BASE_URL", provider.URL)

	src := filepath.Join(t.TempDir(), "song.pdf")
	if err := os.WriteFile(src, numberedPages(5), 0o600); err != nil {
		t.Fatal(err)
	}
	kept := &memoryLines{kept: map[string][]byte{}}
	var last OMRProgress
	run := func(modelName string, note string) (*model.SongAST, error) {
		return ResumeTranscription(context.Background(), "gemini", "key", modelName, src, model.SongbookTOCEntry{Note: note}, kept, func(p OMRProgress) {
			if p.Lines != "" {
				last = p
			}
		})
	}
	if _, err := run("gemini-4-hydrogen", ""); !IsDailyLimit(err) {
		t.Fatalf("first run: %v", err)
	}
	if strings.Count(last.Lines, "d") != 3 || len(kept.kept) != 3 {
		t.Fatalf("kept %d lines, showing %q", len(kept.kept), last.Lines)
	}

	limited = false
	song, err := run("gemini-3.8-flash", "")
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(asked); got != "map[1:1 2:1 3:1 4:2 5:2]" && got != "map[1:1 2:1 3:1 4:2 5:1]" && got != "map[1:1 2:1 3:1 4:1 5:2]" {
		t.Errorf("pages asked for: %s", got)
	}
	if bars := song.Sections[0].Measures; len(bars) != 5 || bars[0].Beats[0].Notes[0].Fret != 1 || bars[4].Beats[0].Notes[0].Fret != 5 {
		t.Errorf("bars: %+v", bars)
	}
	if _, err := run("gemini-3.8-flash", "Capo 4"); err != nil || asked["1"] != 2 {
		t.Errorf("a new note should read every page again: %v %v", err, asked)
	}
}

// Pages of slightly different heights, so no two of them make the same image.
func numberedPages(n int) []byte {
	pdf := buildMinimalMultiPagePDF(n)
	for i := range n {
		pdf = bytes.Replace(pdf, []byte("612 792"), fmt.Appendf(nil, "612 %d", 780-i), 1)
	}
	return pdf
}
