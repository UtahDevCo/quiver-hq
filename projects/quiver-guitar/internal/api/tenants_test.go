package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/seeddata"
)

// startHosted runs the hosted app. The bearer token is taken as the user id.
func startHosted(t *testing.T, filesDir string) *httptest.Server {
	t.Helper()
	return startHostedWith(t, filesDir, func(*Server) {})
}

func startHostedWith(t *testing.T, filesDir string, configure func(*Server)) *httptest.Server {
	t.Helper()
	t.Setenv("QUIVER_FILES_DIR", filesDir)
	dataDir := t.TempDir()
	store, err := db.OpenShared(filepath.Join(dataDir, "public.db"))
	if err != nil {
		t.Fatalf("OpenShared: %v", err)
	}
	srv, err := NewServer(store, dataDir, "saas")
	if err != nil {
		t.Fatalf("NewServer: %v", err)
	}
	srv.LibraryStore = nil
	srv.verifyToken = func(_ context.Context, token string) (string, string, error) {
		if token == "expired" {
			return "", "", errors.New("expired")
		}
		return token, "", nil
	}
	configure(srv)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() {
		ts.Close()
		_ = store.Close()
	})
	return ts
}

func call(t *testing.T, ts *httptest.Server, user, method, path, contentType string, body io.Reader) (int, []byte) {
	t.Helper()
	req, err := http.NewRequest(method, ts.URL+path, body)
	if err != nil {
		t.Fatal(err)
	}
	if user != "" {
		req.Header.Set("Authorization", "Bearer "+user)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, raw
}

func uploadFile(t *testing.T, ts *httptest.Server, user, path, name, content string) []byte {
	t.Helper()
	var buf bytes.Buffer
	form := multipart.NewWriter(&buf)
	part, _ := form.CreateFormFile("file", name)
	_, _ = io.WriteString(part, content)
	_ = form.Close()
	status, raw := call(t, ts, user, http.MethodPost, path, form.FormDataContentType(), &buf)
	if status != http.StatusCreated {
		t.Fatalf("upload %s: %d %s", name, status, raw)
	}
	return raw
}

func TestOriginalsStayWithTheirUploader(t *testing.T) {
	filesDir := t.TempDir()
	ts := startHosted(t, filesDir)

	const secretLyric = "zanzibarlyric"
	upload := `{"id":"private-song","title":"Private Song","artist":"Someone","tempo":90,` +
		`"timeSignature":{"numerator":4,"denominator":4},"sections":[{"id":"a","name":"A","measures":[` +
		`{"index":0,"beats":[{"duration":1,"lyric":"` + secretLyric + `","notes":[]}]}]}]}`
	uploadFile(t, ts, "alice", "/api/songs", "private.json", upload)
	var media map[string]string
	if err := json.Unmarshal(uploadFile(t, ts, "alice", "/api/media/upload", "track.mp3", "AUDIO"), &media); err != nil {
		t.Fatal(err)
	}
	strips := filepath.Join(filesDir, "users", "alice", "strips")
	if err := os.MkdirAll(strips, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(strips, "page.png"), []byte("PNG"), 0o600); err != nil {
		t.Fatal(err)
	}

	private := []string{
		"/api/songs/private-song",
		"/api/songs/private-song/source",
		"/api/songs/private-song/source-info",
		media["url"],
		"/api/strips/page.png",
	}
	for _, path := range private {
		if status, raw := call(t, ts, "alice", http.MethodGet, path, "", nil); status != http.StatusOK {
			t.Errorf("owner GET %s = %d %s", path, status, raw)
		}
		if status, _ := call(t, ts, "bob", http.MethodGet, path, "", nil); status != http.StatusNotFound {
			t.Errorf("another user GET %s = %d, want 404", path, status)
		}
		want := http.StatusUnauthorized
		if path == "/api/songs/private-song" {
			want = http.StatusNotFound
		}
		if status, _ := call(t, ts, "", http.MethodGet, path, "", nil); status != want {
			t.Errorf("visitor GET %s = %d, want %d", path, status, want)
		}
	}
	for _, user := range []string{"", "bob"} {
		for _, query := range []string{"", "?q=" + secretLyric, "?q=Private"} {
			_, raw := call(t, ts, user, http.MethodGet, "/api/songs"+query, "", nil)
			if strings.Contains(string(raw), "Private Song") {
				t.Errorf("%q can find the song with %q", user, query)
			}
		}
	}

	status, raw := call(t, ts, "alice", http.MethodPost, "/api/shares", "application/json", strings.NewReader(`{"songId":"private-song"}`))
	if status != http.StatusCreated {
		t.Fatalf("share: %d %s", status, raw)
	}
	var link map[string]string
	_ = json.Unmarshal(raw, &link)
	sharePath := "/api/shares/" + link["token"]
	status, raw = call(t, ts, "", http.MethodGet, sharePath, "", nil)
	if status != http.StatusOK || !strings.Contains(string(raw), secretLyric) {
		t.Fatalf("share link should show the transcription: %d %s", status, raw)
	}
	for _, leak := range []string{"private.json", "sourceDocument", "ownerUid", "alice"} {
		if strings.Contains(string(raw), leak) {
			t.Errorf("share exposes %q", leak)
		}
	}
	if status, _ := call(t, ts, "bob", http.MethodDelete, sharePath, "", nil); status != http.StatusNotFound {
		t.Errorf("another user revoked the link: %d", status)
	}

	// A new instance has an empty local disk and only the bucket.
	restarted := startHosted(t, filesDir)
	if status, _ := call(t, restarted, "alice", http.MethodGet, "/api/songs/private-song/source", "", nil); status != http.StatusOK {
		t.Errorf("original lost after restart: %d", status)
	}
	if status, _ := call(t, restarted, "", http.MethodGet, sharePath, "", nil); status != http.StatusOK {
		t.Errorf("share lost after restart: %d", status)
	}
	if status, _ := call(t, restarted, "alice", http.MethodDelete, sharePath, "", nil); status != http.StatusNoContent {
		t.Errorf("owner could not revoke the link: %d", status)
	}
	if status, _ := call(t, restarted, "", http.MethodGet, sharePath, "", nil); status != http.StatusNotFound {
		t.Errorf("revoked link still opens: %d", status)
	}
}

func TestVisitorsSeeOnlyPublicDomainSongs(t *testing.T) {
	ts := startHosted(t, t.TempDir())
	_, raw := call(t, ts, "", http.MethodGet, "/api/songs", "", nil)
	var songs []model.SongSummary
	if err := json.Unmarshal(raw, &songs); err != nil || len(songs) == 0 {
		t.Fatalf("visitor library: %v %s", err, raw)
	}
	for _, song := range songs {
		if !song.PublicDomain {
			t.Errorf("%s is public without a license", song.Title)
		}
	}
	blocked := map[string]string{
		"/api/songs/x/agent":         http.MethodPost,
		"/api/songs/x/annotations":   http.MethodPost,
		"/api/songs/x/patches":       http.MethodPost,
		"/api/songs/x/practice-log":  http.MethodPost,
		"/api/songs/x/transcribe":    http.MethodPost,
		"/api/shares":                http.MethodPost,
		"/api/media/upload":          http.MethodPost,
		"/api/profile":               http.MethodPut,
		"/api/songbooks":             http.MethodGet,
		"/api/practice/queue":        http.MethodGet,
		"/api/transcriptions/active": http.MethodGet,
		"/api/songs/x/shares":        http.MethodGet,
	}
	for path, method := range blocked {
		status, raw := call(t, ts, "", method, path, "application/json", strings.NewReader(`{}`))
		if status != http.StatusUnauthorized || !strings.Contains(string(raw), signInRequiredCode) {
			t.Errorf("visitor %s %s = %d %s", method, path, status, raw)
		}
	}
	if status, _ := call(t, ts, "expired", http.MethodGet, "/api/songs", "", nil); status != http.StatusUnauthorized {
		t.Errorf("an expired sign-in fell back to the visitor library: %d", status)
	}
}

func TestWriteFailsWhenTheVaultCannotBeSaved(t *testing.T) {
	filesDir := t.TempDir()
	ts := startHosted(t, filesDir)
	if status, raw := call(t, ts, "alice", http.MethodGet, "/api/songs", "", nil); status != http.StatusOK {
		t.Fatalf("open vault: %d %s", status, raw)
	}
	if err := os.RemoveAll(filepath.Join(filesDir, "users", "alice")); err != nil {
		t.Fatal(err)
	}
	status, _ := call(t, ts, "alice", http.MethodPost, "/api/songs", "application/json", strings.NewReader(`{"title":"T"}`))
	if status != http.StatusInternalServerError {
		t.Fatalf("unsaved write reported %d", status)
	}
}

func TestLibrarySongsArePlayableAsWritten(t *testing.T) {
	seeds, err := seeddata.Songs()
	if err != nil {
		t.Fatal(err)
	}
	for _, seed := range seeds {
		for _, section := range seed.Song.Sections {
			if issues := validateMeasures(section.Measures, seed.Song.TimeSignature); len(issues) > 0 {
				t.Errorf("%s: %v", seed.Song.Title, issues)
			}
		}
	}
}

func TestStaleInstanceCannotOverwriteAVault(t *testing.T) {
	filesDir := t.TempDir()
	older, newer := startHosted(t, filesDir), startHosted(t, filesDir)
	add := func(ts *httptest.Server, title string) int {
		status, _ := call(t, ts, "alice", http.MethodPost, "/api/songs", "application/json", strings.NewReader(`{"title":"`+title+`"}`))
		return status
	}
	if status := add(older, "First"); status != http.StatusCreated {
		t.Fatalf("first write: %d", status)
	}
	if status := add(newer, "Second"); status != http.StatusCreated {
		t.Fatalf("second write: %d", status)
	}
	if status := add(older, "Lost"); status != http.StatusInternalServerError {
		t.Fatalf("stale instance write: %d, want 500", status)
	}
	if status := add(older, "Third"); status != http.StatusCreated {
		t.Fatalf("write after reload: %d", status)
	}
	_, raw := call(t, older, "alice", http.MethodGet, "/api/songs", "", nil)
	for _, title := range []string{"First", "Second", "Third"} {
		if !strings.Contains(string(raw), `"`+title+`"`) {
			t.Errorf("%s is missing after the reload", title)
		}
	}
}

func TestEstimateUsesOnlyTheAccountsOwnRuns(t *testing.T) {
	files := t.TempDir()
	dir := filepath.Join(files, "users", "ann")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	store, err := db.OpenShared(filepath.Join(dir, "vault.db"))
	if err != nil {
		t.Fatal(err)
	}
	for _, run := range []model.TranscriptionRun{
		{SongID: "a", Model: "gemini-4-hydrogen", Status: "completed", CreatedAt: "2027-01-01T00:00:00Z", PagesProcessed: 10, InputTokens: 100_000, OutputTokens: 100_000},
		{SongID: "b", Model: "gemini-4-hydrogen", Status: "error", PagesProcessed: 10, InputTokens: 900_000, OutputTokens: 900_000, EstimatedCostUSD: 2},
		{SongID: "book", Model: "gemini-4-hydrogen", Status: "contents", PagesProcessed: 8, InputTokens: 900_000, OutputTokens: 900_000, EstimatedCostUSD: 0.5},
	} {
		if _, err := store.SaveTranscriptionRun(context.Background(), &run); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	ts := startHosted(t, files)
	for user, want := range map[string]string{
		"ann": `{"costPerPageUsd":0.09,"measured":true}`,
		"bob": `{"costPerPageUsd":0.066825,"measured":false}`,
	} {
		status, raw := call(t, ts, user, http.MethodGet, "/api/transcriptions/estimate?model=gemini-4-hydrogen", "", nil)
		if status != http.StatusOK || strings.TrimSpace(string(raw)) != want {
			t.Errorf("%s: %d %s, want %s", user, status, raw, want)
		}
	}
	for user, want := range map[string]string{"ann": `{"contentsUsd":0.5,"songsUsd":2}`, "bob": `{"contentsUsd":0,"songsUsd":0}`} {
		if _, raw := call(t, ts, user, http.MethodGet, "/api/transcriptions/spend", "", nil); strings.TrimSpace(string(raw)) != want {
			t.Errorf("%s spent %s, want %s", user, raw, want)
		}
	}
	if status, _ := call(t, ts, "", http.MethodGet, "/api/transcriptions/spend", "", nil); status != http.StatusUnauthorized {
		t.Errorf("signed out spend: %d", status)
	}
	if status, _ := call(t, ts, "", http.MethodGet, "/api/transcriptions/estimate?model=gemini-4-hydrogen", "", nil); status != http.StatusUnauthorized {
		t.Errorf("signed out: %d", status)
	}
}
