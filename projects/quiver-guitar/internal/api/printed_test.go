package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr/sheettest"
)

func TestReadOneBarAgain(t *testing.T) {
	if !hasPopplerSplitTools() {
		t.Skip("poppler not installed on host")
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"{\"sections\":[{\"measures\":[[\"1 1/5\"]]}]}"}]}],"usage":{"total_input_tokens":2000,"total_output_tokens":100,"total_tokens":2100}}`)
	}))
	defer provider.Close()
	t.Setenv("GEMINI_API_BASE_URL", provider.URL)
	t.Setenv("GEMINI_API_KEY", "key")
	ts, store := setupTestServer(t)

	contentType, form := pdfForm("sheet.pdf", string(sheettest.PDF(2, 3)))
	if status, raw := call(t, ts, "", http.MethodPut, "/api/songs/fixture-song/source", contentType, form); status != http.StatusOK {
		t.Fatalf("attach: %d %s", status, raw)
	}
	before, err := store.GetSong(t.Context(), "fixture-song")
	if err != nil {
		t.Fatal(err)
	}
	get := func(path string) (int, []byte) { return call(t, ts, "", http.MethodGet, path, "", nil) }
	read := func(bar, body string) (int, []byte) {
		return call(t, ts, "", http.MethodPost, "/api/songs/fixture-song/printed/bars/"+bar+"/read", "application/json", strings.NewReader(body))
	}

	status, raw := get("/api/songs/fixture-song/printed")
	var music struct {
		pdfomr.PrintedMusic
		Cost float64 `json:"costPerBarUsd"`
	}
	if err := json.Unmarshal(raw, &music); err != nil || status != http.StatusOK || len(music.Bars) != 5 || music.Cost <= 0 {
		t.Fatalf("printed: %d %s", status, raw)
	}
	if status, raw := get("/api/songs/fixture-song/printed/pages/1"); status != http.StatusOK || !strings.HasPrefix(string(raw), "\xff\xd8\xff") {
		t.Errorf("page 1: %d", status)
	}
	if status, _ := get("/api/songs/fixture-song/printed/pages/2"); status != http.StatusNotFound {
		t.Errorf("page 2: %d", status)
	}

	status, raw = read("3", `{"note":"higher"}`)
	var answer struct {
		Measure model.Measure `json:"measure"`
		Cost    float64       `json:"costUsd"`
	}
	if err := json.Unmarshal(raw, &answer); err != nil || status != http.StatusOK || answer.Cost <= 0 {
		t.Fatalf("read: %d %s", status, raw)
	}
	if m := answer.Measure; m.Line != 2 || len(m.Beats) != 1 || m.Beats[0].Notes[0].Fret != 5 {
		t.Errorf("measure: %+v", m)
	}
	after, err := store.GetSong(t.Context(), "fixture-song")
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Errorf("reading a bar changed the song: %v", err)
	}
	runs, err := store.ListTranscriptionRuns(t.Context(), "fixture-song")
	if err != nil || len(runs) != 1 || runs[0].MeasureCount != 1 || runs[0].EstimatedCostUSD != answer.Cost {
		t.Errorf("runs: %+v %v", runs, err)
	}
	if status, _ := read("5", `{}`); status != http.StatusNotFound {
		t.Errorf("a bar past the end: %d", status)
	}
	if status, _ := read("0", `{"note":"`+strings.Repeat("a", 501)+`"}`); status != http.StatusBadRequest {
		t.Errorf("long note: %d", status)
	}
}

func TestPrintedMusicStaysWithItsUploader(t *testing.T) {
	ts := startHosted(t, t.TempDir())
	for _, path := range []string{"/api/songs/x/printed", "/api/songs/x/printed/pages/1"} {
		if status, _ := call(t, ts, "", http.MethodGet, path, "", nil); status != http.StatusUnauthorized {
			t.Errorf("%s: %d", path, status)
		}
	}
	if status, _ := call(t, ts, "", http.MethodPost, "/api/songs/x/printed/bars/0/read", "", nil); status != http.StatusUnauthorized {
		t.Errorf("read: %d", status)
	}
}
