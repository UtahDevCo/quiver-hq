package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
	"github.com/quiver-hq/quiver-guitar/internal/testsong"
)

func setupTestServer(t *testing.T) (*httptest.Server, *db.Store) {
	t.Helper()
	dataDir := t.TempDir()
	store, err := db.Open(filepath.Join(dataDir, "vault.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	library, err := store.ListSongs(t.Context(), "")
	if err != nil {
		t.Fatalf("ListSongs: %v", err)
	}
	for _, song := range library {
		if err := store.DeleteSong(t.Context(), song.ID); err != nil {
			t.Fatalf("DeleteSong: %v", err)
		}
	}
	if _, err := store.SaveSong(t.Context(), testsong.Song()); err != nil {
		t.Fatalf("SaveSong: %v", err)
	}
	srv, err := NewServer(store, dataDir, "local")
	if err != nil {
		t.Fatalf("NewServer: %v", err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() {
		ts.Close()
		_ = store.Close()
	})
	return ts, store
}

func TestHealthAndSPAFallback(t *testing.T) {
	ts, _ := setupTestServer(t)

	resp, err := http.Get(ts.URL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status=%d, want 200", resp.StatusCode)
	}
	var body map[string]string
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body["status"] != "ok" || body["mode"] != "local" || body["version"] != Version {
		t.Fatalf("unexpected health body: %+v", body)
	}

	// SPA fallback on unknown non-API route
	spaResp, err := http.Get(ts.URL + "/songs/fixture-song")
	if err != nil {
		t.Fatalf("GET /songs/fixture-song: %v", err)
	}
	defer spaResp.Body.Close()
	if spaResp.StatusCode != http.StatusOK {
		t.Fatalf("SPA fallback status=%d, want 200", spaResp.StatusCode)
	}
	htmlBytes, _ := io.ReadAll(spaResp.Body)
	if !strings.Contains(string(htmlBytes), `<div id="root">`) {
		t.Fatalf("expected index.html content, got: %s", string(htmlBytes))
	}

	// Unknown /api/ path returns 404 JSON
	notFoundResp, err := http.Get(ts.URL + "/api/does-not-exist")
	if err != nil {
		t.Fatalf("GET /api/does-not-exist: %v", err)
	}
	defer notFoundResp.Body.Close()
	if notFoundResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown api status=%d, want 404", notFoundResp.StatusCode)
	}
}

func TestSongsCRUDAndSearch(t *testing.T) {
	ts, _ := setupTestServer(t)

	// Search the fixture
	for _, q := range []string{"Fixture", "Players", "lantern"} {
		resp, err := http.Get(ts.URL + "/api/songs?q=" + q)
		if err != nil {
			t.Fatalf("GET /api/songs?q=%s: %v", q, err)
		}
		var list []model.SongSummary
		if err := json.NewDecoder(resp.Body).Decode(&list); err != nil {
			t.Fatalf("decode: %v", err)
		}
		resp.Body.Close()
		if len(list) != 1 || list[0].ID != "fixture-song" {
			t.Fatalf("search %q returned %+v", q, list)
		}
	}

	// Create JSON song
	newSong := model.SongAST{
		Title:        "Wonderwall",
		Artist:       "Oasis",
		Tempo:        87,
		KeySignature: "F#m",
		Capo:         2,
		Tuning:       model.StandardTunings["e-standard"],
	}
	payload, _ := json.Marshal(newSong)
	createResp, err := http.Post(ts.URL+"/api/songs", "application/json", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("POST /api/songs: %v", err)
	}
	if createResp.StatusCode != http.StatusCreated {
		t.Fatalf("create status=%d, want 201", createResp.StatusCode)
	}
	var created model.SongAST
	_ = json.NewDecoder(createResp.Body).Decode(&created)
	createResp.Body.Close()
	if created.ID == "" || created.Title != "Wonderwall" {
		t.Fatalf("unexpected created song: %+v", created)
	}

	// Update song
	created.Tempo = 90
	updPayload, _ := json.Marshal(created)
	req, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/songs/"+created.ID, bytes.NewReader(updPayload))
	req.Header.Set("Content-Type", "application/json")
	updResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("PUT /api/songs: %v", err)
	}
	if updResp.StatusCode != http.StatusOK {
		t.Fatalf("update status=%d, want 200", updResp.StatusCode)
	}
	var updated model.SongAST
	_ = json.NewDecoder(updResp.Body).Decode(&updated)
	updResp.Body.Close()
	if updated.Tempo != 90 {
		t.Fatalf("tempo=%v, want 90", updated.Tempo)
	}

	// Delete song
	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/songs/"+created.ID, nil)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("DELETE /api/songs: %v", err)
	}
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete status=%d, want 204", delResp.StatusCode)
	}

	// Verify 404 after delete
	getResp, _ := http.Get(ts.URL + "/api/songs/" + created.ID)
	getResp.Body.Close()
	if getResp.StatusCode != http.StatusNotFound {
		t.Fatalf("get after delete status=%d, want 404", getResp.StatusCode)
	}
}

func TestProfileEndpoints(t *testing.T) {
	ts, _ := setupTestServer(t)

	resp, err := http.Get(ts.URL + "/api/profile")
	if err != nil {
		t.Fatalf("GET /api/profile: %v", err)
	}
	var prof model.GuitarProfile
	_ = json.NewDecoder(resp.Body).Decode(&prof)
	resp.Body.Close()
	if prof.TuningID != "eb-standard" || prof.Name != "My Acoustic (Eb Standard)" {
		t.Fatalf("unexpected default profile: %+v", prof)
	}

	prof.Name = "Studio Dreadnought (Drop D)"
	prof.TuningID = "drop-d"
	prof.TuningName = "Drop D"
	prof.Strings = []int{38, 45, 50, 55, 59, 64}
	body, _ := json.Marshal(prof)
	req, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/profile", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	putResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("PUT /api/profile: %v", err)
	}
	var saved model.GuitarProfile
	_ = json.NewDecoder(putResp.Body).Decode(&saved)
	putResp.Body.Close()
	if putResp.StatusCode != http.StatusOK || saved.TuningID != "drop-d" {
		t.Fatalf("unexpected saved profile: status=%d %+v", putResp.StatusCode, saved)
	}
}

func TestVoicingsAnnotationsPatchesAndMedia(t *testing.T) {
	ts, _ := setupTestServer(t)

	// Valid voicing
	validVoicing := model.Voicing{
		Name:         "C Major Open",
		Chord:        "C",
		TuningID:     "e-standard",
		Frets:        []int{-1, 3, 2, 0, 1, 0},
		ExpectedMIDI: []int{-1, 48, 52, 55, 60, 64},
	}
	vp, _ := json.Marshal(validVoicing)
	vResp, err := http.Post(ts.URL+"/api/voicings", "application/json", bytes.NewReader(vp))
	if err != nil {
		t.Fatalf("POST /api/voicings: %v", err)
	}
	vResp.Body.Close()
	if vResp.StatusCode != http.StatusCreated {
		t.Fatalf("valid voicing status=%d, want 201", vResp.StatusCode)
	}

	// Invalid voicing (checksum mismatch)
	badVoicing := model.Voicing{
		Name:         "Bad C",
		Chord:        "C",
		TuningID:     "e-standard",
		Frets:        []int{-1, 3, 2, 0, 1, 0},
		ExpectedMIDI: []int{-1, 49, 52, 55, 60, 64}, // 45+3=48, not 49
	}
	bp, _ := json.Marshal(badVoicing)
	bResp, err := http.Post(ts.URL+"/api/voicings", "application/json", bytes.NewReader(bp))
	if err != nil {
		t.Fatalf("POST /api/voicings (bad): %v", err)
	}
	bResp.Body.Close()
	if bResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad voicing status=%d, want 400", bResp.StatusCode)
	}

	// Query voicings
	qResp, _ := http.Get(ts.URL + "/api/voicings?chord=C&tuning=e-standard")
	var voicings []model.Voicing
	_ = json.NewDecoder(qResp.Body).Decode(&voicings)
	qResp.Body.Close()
	if len(voicings) != 1 || voicings[0].Chord != "C" {
		t.Fatalf("expected 1 C voicing, got %+v", voicings)
	}

	// Annotations CRUD
	ann := model.Annotation{
		Layer:  "personal",
		Anchor: model.SemanticAnchor{SectionID: "intro", BarIndex: 1, BeatOffset: 2},
		Body:   "Watch the F#m to Bm7 transition",
	}
	ap, _ := json.Marshal(ann)
	aResp, _ := http.Post(ts.URL+"/api/songs/fixture-song/annotations", "application/json", bytes.NewReader(ap))
	var createdAnn model.Annotation
	_ = json.NewDecoder(aResp.Body).Decode(&createdAnn)
	aResp.Body.Close()
	if aResp.StatusCode != http.StatusCreated || createdAnn.ID == "" {
		t.Fatalf("create annotation failed: status=%d %+v", aResp.StatusCode, createdAnn)
	}

	delAnnReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/songs/fixture-song/annotations/"+createdAnn.ID, nil)
	delAnnResp, _ := http.DefaultClient.Do(delAnnReq)
	delAnnResp.Body.Close()
	if delAnnResp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete annotation status=%d, want 204", delAnnResp.StatusCode)
	}

	// Measure patches CRUD
	patch := model.MeasurePatch{
		BarStart:   1,
		BarEnd:     2,
		Author:     "Chris",
		Summary:    "Fix bass note on beat 2",
		BeforeJSON: `{"fret":2}`,
		AfterJSON:  `{"fret":3}`,
	}
	pp, _ := json.Marshal(patch)
	pResp, _ := http.Post(ts.URL+"/api/songs/fixture-song/patches", "application/json", bytes.NewReader(pp))
	pResp.Body.Close()
	if pResp.StatusCode != http.StatusCreated {
		t.Fatalf("create patch status=%d, want 201", pResp.StatusCode)
	}

	listPResp, _ := http.Get(ts.URL + "/api/songs/fixture-song/patches")
	var patches []model.MeasurePatch
	_ = json.NewDecoder(listPResp.Body).Decode(&patches)
	listPResp.Body.Close()
	if len(patches) != 1 || patches[0].Status != "pending" {
		t.Fatalf("expected 1 pending patch, got %+v", patches)
	}

	// Media upload & HTTP Range streaming
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "backing.mp3")
	audioBytes := []byte("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
	_, _ = fw.Write(audioBytes)
	_ = mw.Close()

	mResp, err := http.Post(ts.URL+"/api/media/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatalf("POST /api/media/upload: %v", err)
	}
	var mOut map[string]string
	_ = json.NewDecoder(mResp.Body).Decode(&mOut)
	mResp.Body.Close()
	if mResp.StatusCode != http.StatusCreated || mOut["url"] == "" {
		t.Fatalf("media upload failed: status=%d %+v", mResp.StatusCode, mOut)
	}

	// Range request
	rangeReq, _ := http.NewRequest(http.MethodGet, ts.URL+mOut["url"], nil)
	rangeReq.Header.Set("Range", "bytes=10-15")
	rangeResp, err := http.DefaultClient.Do(rangeReq)
	if err != nil {
		t.Fatalf("GET range media: %v", err)
	}
	rangeBody, _ := io.ReadAll(rangeResp.Body)
	rangeResp.Body.Close()
	if rangeResp.StatusCode != http.StatusPartialContent || string(rangeBody) != "ABCDEF" {
		t.Fatalf("range stream failed: status=%d body=%q", rangeResp.StatusCode, string(rangeBody))
	}
}

func TestLongSongAndFTS5(t *testing.T) {
	ts, _ := setupTestServer(t)

	resp, err := http.Get(ts.URL + "/api/songs/fixture-song")
	if err != nil {
		t.Fatalf("GET /api/songs/fixture-song: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status=%d, want 200", resp.StatusCode)
	}
	var song model.SongAST
	if err := json.NewDecoder(resp.Body).Decode(&song); err != nil {
		t.Fatalf("decode fixture: %v", err)
	}

	var allMeasures []model.Measure
	for _, sec := range song.Sections {
		allMeasures = append(allMeasures, sec.Measures...)
	}
	if len(allMeasures) <= 80 {
		t.Fatalf("expected > 80 measures in the fixture, got %d", len(allMeasures))
	}
	for i, m := range allMeasures {
		if m.Index != i {
			t.Fatalf("measure %d has non-sequential index %d", i, m.Index)
		}
	}
	if issues := validateMeasures(allMeasures, song.TimeSignature); len(issues) > 0 {
		t.Fatalf("fixture failed validation (%d issues): %v", len(issues), issues[:min(5, len(issues))])
	}

	for _, q := range []string{"harbor", "lantern", "bright"} {
		sResp, err := http.Get(ts.URL + "/api/songs?q=" + q)
		if err != nil {
			t.Fatalf("GET /api/songs?q=%s: %v", q, err)
		}
		var list []model.SongSummary
		if err := json.NewDecoder(sResp.Body).Decode(&list); err != nil {
			t.Fatalf("decode search %q: %v", q, err)
		}
		sResp.Body.Close()
		if len(list) != 1 || list[0].ID != "fixture-song" {
			t.Fatalf("FTS5 search %q returned %+v, want [fixture-song]", q, list)
		}
	}
}

func TestShareSnapshotsUnlistedAndE2EE(t *testing.T) {
	ts, store := setupTestServer(t)

	// Attach a localAudioFile to fixture-song to test automatic stripping
	song, err := store.GetSong(t.Context(), "fixture-song")
	if err != nil {
		t.Fatalf("GetSong: %v", err)
	}
	song.LocalAudioFile = "/api/media/private-backing-track.mp3"
	song.Source = "songbook:my-book.pdf (pp. 5-14)"
	song.SourceDocument = &model.SourceDocument{Kind: "pdf", Filename: "my-book.pdf", URL: "/api/songs/fixture-song/source"}
	song.TranscriptionUsage = &model.TranscriptionUsage{Model: "m"}
	if _, err := store.SaveSong(t.Context(), song); err != nil {
		t.Fatalf("SaveSong: %v", err)
	}

	// 1. An unlisted share carries the transcription and nothing that identifies the original
	unlistedReq := `{"songId":"fixture-song","mode":"unlisted"}`
	uResp, err := http.Post(ts.URL+"/api/shares", "application/json", strings.NewReader(unlistedReq))
	if err != nil {
		t.Fatalf("POST /api/shares (unlisted): %v", err)
	}
	var uOut map[string]string
	_ = json.NewDecoder(uResp.Body).Decode(&uOut)
	uResp.Body.Close()
	if uResp.StatusCode != http.StatusCreated || uOut["token"] == "" || uOut["shareUrl"] != "/s/"+uOut["token"] || uOut["mode"] != "unlisted" {
		t.Fatalf("unexpected unlisted share response: status=%d body=%+v", uResp.StatusCode, uOut)
	}

	getUResp, err := http.Get(ts.URL + "/api/shares/" + uOut["token"])
	if err != nil {
		t.Fatalf("GET /api/shares/%s: %v", uOut["token"], err)
	}
	var uSnap model.ShareSnapshot
	_ = json.NewDecoder(getUResp.Body).Decode(&uSnap)
	getUResp.Body.Close()
	if getUResp.StatusCode != http.StatusOK || uSnap.Mode != "unlisted" {
		t.Fatalf("unexpected get unlisted share: status=%d snap=%+v", getUResp.StatusCode, uSnap)
	}
	var sharedSong model.SongAST
	if err := json.Unmarshal([]byte(uSnap.PayloadJSON), &sharedSong); err != nil {
		t.Fatalf("unmarshal shared payload: %v", err)
	}
	want := *song
	want.LocalAudioFile, want.Source, want.SourceDocument, want.TranscriptionUsage = "", "", nil, nil
	if !reflect.DeepEqual(sharedSong, want) {
		t.Fatalf("shared song differs from the bare transcription: source=%q doc=%+v audio=%q usage=%+v",
			sharedSong.Source, sharedSong.SourceDocument, sharedSong.LocalAudioFile, sharedSong.TranscriptionUsage)
	}

	// 2. E2EE share stores opaque encryptedBlob only
	e2eeReq := `{"songId":"fixture-song","mode":"e2ee","encryptedBlob":"AESGCM::opaque-ciphertext-base64"}`
	eResp, err := http.Post(ts.URL+"/api/shares", "application/json", strings.NewReader(e2eeReq))
	if err != nil {
		t.Fatalf("POST /api/shares (e2ee): %v", err)
	}
	var eOut map[string]string
	_ = json.NewDecoder(eResp.Body).Decode(&eOut)
	eResp.Body.Close()
	if eResp.StatusCode != http.StatusCreated || eOut["mode"] != "e2ee" {
		t.Fatalf("unexpected e2ee share response: status=%d body=%+v", eResp.StatusCode, eOut)
	}

	getEResp, _ := http.Get(ts.URL + "/api/shares/" + eOut["token"])
	var eSnap model.ShareSnapshot
	_ = json.NewDecoder(getEResp.Body).Decode(&eSnap)
	getEResp.Body.Close()
	if getEResp.StatusCode != http.StatusOK || eSnap.EncryptedBlob != "AESGCM::opaque-ciphertext-base64" || eSnap.PayloadJSON != "" {
		t.Fatalf("unexpected e2ee snapshot: status=%d snap=%+v", getEResp.StatusCode, eSnap)
	}

	// 3. Unknown token returns 404
	nfResp, _ := http.Get(ts.URL + "/api/shares/doesnotexist")
	nfResp.Body.Close()
	if nfResp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown share status=%d, want 404", nfResp.StatusCode)
	}
}

func TestScoringAgentAndPatchApply(t *testing.T) {
	ts, _ := setupTestServer(t)

	// Invoke Scoring Agent for Travis-picking bars 0..1
	agentReq := model.AgentRequest{
		Prompt:   "Rearrange bars 1-2 with a playable Travis-picking arpeggio pattern",
		BarStart: 0,
		BarEnd:   1,
	}
	body, _ := json.Marshal(agentReq)
	resp, err := http.Post(ts.URL+"/api/songs/fixture-song/agent", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("POST /api/songs/fixture-song/agent: %v", err)
	}
	var agentResp model.AgentResponse
	if err := json.NewDecoder(resp.Body).Decode(&agentResp); err != nil {
		t.Fatalf("decode agentResp: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("agent status=%d, want 200", resp.StatusCode)
	}
	if agentResp.Patch == nil || agentResp.Patch.ID == "" || agentResp.Patch.Status != "pending" {
		t.Fatalf("expected pending patch from agent, got %+v", agentResp)
	}
	if len(agentResp.ValidationIssues) != 0 {
		t.Fatalf("expected 0 validation issues after agent edit, got %v", agentResp.ValidationIssues)
	}

	// Apply the patch via PUT /api/songs/fixture-song/patches/{patchId}
	applyReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/songs/fixture-song/patches/"+agentResp.Patch.ID, strings.NewReader(`{"status":"applied"}`))
	applyReq.Header.Set("Content-Type", "application/json")
	applyResp, err := http.DefaultClient.Do(applyReq)
	if err != nil {
		t.Fatalf("PUT patch apply: %v", err)
	}
	var appliedPatch model.MeasurePatch
	_ = json.NewDecoder(applyResp.Body).Decode(&appliedPatch)
	applyResp.Body.Close()
	if applyResp.StatusCode != http.StatusOK || appliedPatch.Status != "applied" {
		t.Fatalf("apply patch failed: status=%d patch=%+v", applyResp.StatusCode, appliedPatch)
	}

	// Verify song bar 0 was updated with the Travis-picking pattern (8 eighth notes)
	songResp, _ := http.Get(ts.URL + "/api/songs/fixture-song")
	var updatedSong model.SongAST
	_ = json.NewDecoder(songResp.Body).Decode(&updatedSong)
	songResp.Body.Close()
	bar0 := updatedSong.Sections[0].Measures[0]
	if len(bar0.Beats) != 8 || bar0.StrumPattern != "p+m p i a p m p i" {
		t.Fatalf("expected bar 0 updated to Travis-picking pattern, got beats=%d strum=%q", len(bar0.Beats), bar0.StrumPattern)
	}
}

func TestSongbookUploadTOCSplitAndDemoStrips(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	ts, _ := setupTestServer(t)

	// 1. Upload songbook PDF
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", "pop-acoustic-standards.pdf")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write([]byte("%PDF-1.4\n% dummy test pdf\n"))
	_ = mw.Close()

	upResp, err := http.Post(ts.URL+"/api/songbooks/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatalf("POST /api/songbooks/upload: %v", err)
	}
	var book model.Songbook
	if err := json.NewDecoder(upResp.Body).Decode(&book); err != nil {
		t.Fatalf("decode uploaded songbook: %v", err)
	}
	upResp.Body.Close()
	if upResp.StatusCode != http.StatusCreated {
		t.Fatalf("upload status=%d, want 201", upResp.StatusCode)
	}
	if book.ID == "" || len(book.TOC) != 15 || book.TOC[0].Title != "Africa" {
		t.Fatalf("unexpected songbook: %+v", book)
	}

	// 2. List songbooks
	listResp, err := http.Get(ts.URL + "/api/songbooks")
	if err != nil {
		t.Fatalf("GET /api/songbooks: %v", err)
	}
	var books []model.Songbook
	_ = json.NewDecoder(listResp.Body).Decode(&books)
	listResp.Body.Close()
	if listResp.StatusCode != http.StatusOK || len(books) != 1 || books[0].ID != book.ID {
		t.Fatalf("unexpected list songbooks: status=%d books=%+v", listResp.StatusCode, books)
	}

	// 3. Update TOC via PUT /api/songbooks/{id}/toc
	book.TOC[1].Capo = 2
	tocPayload, _ := json.Marshal(map[string]any{"toc": book.TOC})
	tocReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/songbooks/"+book.ID+"/toc", bytes.NewReader(tocPayload))
	tocReq.Header.Set("Content-Type", "application/json")
	tocResp, err := http.DefaultClient.Do(tocReq)
	if err != nil {
		t.Fatalf("PUT /api/songbooks/%s/toc: %v", book.ID, err)
	}
	var updatedBook model.Songbook
	_ = json.NewDecoder(tocResp.Body).Decode(&updatedBook)
	tocResp.Body.Close()
	if tocResp.StatusCode != http.StatusOK || updatedBook.TOC[1].Capo != 2 {
		t.Fatalf("unexpected updated TOC: status=%d capo=%d", tocResp.StatusCode, updatedBook.TOC[1].Capo)
	}

	// 4. Split selected TOC entry (Hotel California, index 1)
	splitResp, err := http.Post(ts.URL+"/api/songbooks/"+book.ID+"/split", "application/json", strings.NewReader(`{"entryIndex":1}`))
	if err != nil {
		t.Fatalf("POST /api/songbooks/%s/split: %v", book.ID, err)
	}
	var splitOut struct {
		Song   model.SongAST    `json:"song"`
		Strips []model.PdfStrip `json:"strips"`
	}
	if err := json.NewDecoder(splitResp.Body).Decode(&splitOut); err != nil {
		t.Fatalf("decode split response: %v", err)
	}
	splitResp.Body.Close()
	if splitResp.StatusCode != http.StatusCreated {
		t.Fatalf("split status=%d, want 201", splitResp.StatusCode)
	}
	if splitOut.Song.ID == "" || splitOut.Song.Title != "Hotel California" || splitOut.Song.Capo != 2 {
		t.Fatalf("unexpected split song: %+v", splitOut.Song)
	}
	if len(splitOut.Strips) == 0 || !strings.HasPrefix(splitOut.Strips[0].ImageURL, "/api/strips/") {
		t.Fatalf("unexpected split strips: %+v", splitOut.Strips)
	}

	// 5. Generate demo review strips on seeded fixture-song
	demoResp, err := http.Post(ts.URL+"/api/songs/fixture-song/strips/demo", "application/json", nil)
	if err != nil {
		t.Fatalf("POST /api/songs/fixture-song/strips/demo: %v", err)
	}
	var demoStrips []model.PdfStrip
	if err := json.NewDecoder(demoResp.Body).Decode(&demoStrips); err != nil {
		t.Fatalf("decode demo strips: %v", err)
	}
	demoResp.Body.Close()
	if demoResp.StatusCode != http.StatusCreated || len(demoStrips) != 3 {
		t.Fatalf("unexpected demo strips: status=%d count=%d", demoResp.StatusCode, len(demoStrips))
	}
	if demoStrips[0].Status != "verified" || demoStrips[1].Status != "amber" || demoStrips[2].Status != "verified" {
		t.Fatalf("unexpected demo strip statuses: %s, %s, %s", demoStrips[0].Status, demoStrips[1].Status, demoStrips[2].Status)
	}
	if len(demoStrips[1].Mismatches) != 1 || demoStrips[1].Mismatches[0].MeasureIndex != 5 || demoStrips[1].Mismatches[0].BeatIndex != 1 {
		t.Fatalf("expected Bar 6 Beat 2 mismatch on demo strip 2, got %+v", demoStrips[1].Mismatches)
	}

	// 6. GET /api/songs/fixture-song/strips
	getStripsResp, err := http.Get(ts.URL + "/api/songs/fixture-song/strips")
	if err != nil {
		t.Fatalf("GET /api/songs/fixture-song/strips: %v", err)
	}
	var fetchedStrips []model.PdfStrip
	_ = json.NewDecoder(getStripsResp.Body).Decode(&fetchedStrips)
	getStripsResp.Body.Close()
	if getStripsResp.StatusCode != http.StatusOK || len(fetchedStrips) != 3 {
		t.Fatalf("GET strips failed: status=%d count=%d", getStripsResp.StatusCode, len(fetchedStrips))
	}

	// 7. GET /api/strips/{filename} serves a valid PNG
	imgResp, err := http.Get(ts.URL + fetchedStrips[0].ImageURL)
	if err != nil {
		t.Fatalf("GET strip PNG: %v", err)
	}
	imgBytes, _ := io.ReadAll(imgResp.Body)
	imgResp.Body.Close()
	if imgResp.StatusCode != http.StatusOK || len(imgBytes) < 8 || string(imgBytes[:4]) != "\x89PNG" {
		t.Fatalf("expected valid PNG from %s, got status=%d len=%d", fetchedStrips[0].ImageURL, imgResp.StatusCode, len(imgBytes))
	}

	// 8. Path traversal protection on /api/strips/{filename}
	travResp, _ := http.Get(ts.URL + "/api/strips/..%2Fvault.db")
	travResp.Body.Close()
	if travResp.StatusCode != http.StatusBadRequest && travResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 400/404 for path traversal, got %d", travResp.StatusCode)
	}
}

func TestPracticeTelemetrySM2AndSmartQueue(t *testing.T) {
	ts, store := setupTestServer(t)

	song, err := store.GetSong(t.Context(), "fixture-song")
	if err != nil {
		t.Fatalf("GetSong fixture-song: %v", err)
	}

	// 1. Unpracticed queue is never empty (returns Bars 1-4 warmup)
	initQResp, err := http.Get(ts.URL + "/api/practice/queue?minutes=15")
	if err != nil {
		t.Fatalf("GET /api/practice/queue (initial): %v", err)
	}
	var initQueue model.PracticeQueueResponse
	if err := json.NewDecoder(initQResp.Body).Decode(&initQueue); err != nil {
		t.Fatalf("decode initial queue: %v", err)
	}
	initQResp.Body.Close()
	if initQResp.StatusCode != http.StatusOK || len(initQueue.Items) == 0 {
		t.Fatalf("expected non-empty warmup queue, got status=%d queue=%+v", initQResp.StatusCode, initQueue)
	}
	if initQueue.Items[0].SongID != "fixture-song" || initQueue.Items[0].BarStart != 0 || initQueue.Items[0].BarEnd != 3 {
		t.Fatalf("expected fixture-song Bars 1-4 warmup, got %+v", initQueue.Items[0])
	}

	// 2. Log a weak take (0.65 accuracy on Bars 5-8 -> 0-indexed 4..7)
	weakReq := map[string]any{
		"mode":           "micro-gym",
		"barStart":       4,
		"barEnd":         7,
		"tempoPct":       80,
		"accuracy":       0.65,
		"timingDriftMs":  42.5,
		"switchesPerMin": 18,
		"barResults": []model.BarTakeResult{
			{MeasureIndex: 4, Accuracy: 0.65, TimingDriftMs: 40, PitchAccuracy: 0.70},
			{MeasureIndex: 5, Accuracy: 0.65, TimingDriftMs: 45, PitchAccuracy: 0.68},
			{MeasureIndex: 6, Accuracy: 0.65, TimingDriftMs: 41, PitchAccuracy: 0.66},
			{MeasureIndex: 7, Accuracy: 0.65, TimingDriftMs: 44, PitchAccuracy: 0.65},
		},
	}
	weakBody, _ := json.Marshal(weakReq)
	wResp, err := http.Post(ts.URL+"/api/songs/fixture-song/practice-log", "application/json", bytes.NewReader(weakBody))
	if err != nil {
		t.Fatalf("POST weak practice-log: %v", err)
	}
	wResp.Body.Close()
	if wResp.StatusCode != http.StatusCreated {
		t.Fatalf("weak practice-log status=%d, want 201", wResp.StatusCode)
	}

	// 3. Log a clean take (0.95 accuracy on Bars 1-4 -> 0-indexed 0..3) at 100% tempo
	cleanReq1 := map[string]any{
		"mode":           "listen",
		"barStart":       0,
		"barEnd":         3,
		"tempoPct":       100,
		"accuracy":       0.95,
		"timingDriftMs":  11.0,
		"switchesPerMin": 0,
		"barResults": []model.BarTakeResult{
			{MeasureIndex: 0, Accuracy: 0.95, TimingDriftMs: 10, PitchAccuracy: 0.96},
			{MeasureIndex: 1, Accuracy: 0.95, TimingDriftMs: 12, PitchAccuracy: 0.95},
			{MeasureIndex: 2, Accuracy: 0.95, TimingDriftMs: 11, PitchAccuracy: 0.97},
			{MeasureIndex: 3, Accuracy: 0.95, TimingDriftMs: 11, PitchAccuracy: 0.95},
		},
	}
	cleanBody1, _ := json.Marshal(cleanReq1)
	c1Resp, err := http.Post(ts.URL+"/api/songs/fixture-song/practice-log", "application/json", bytes.NewReader(cleanBody1))
	if err != nil {
		t.Fatalf("POST clean practice-log 1: %v", err)
	}
	c1Resp.Body.Close()
	if c1Resp.StatusCode != http.StatusCreated {
		t.Fatalf("clean practice-log 1 status=%d, want 201", c1Resp.StatusCode)
	}

	// 4. Log a second clean take on Bars 1-4 at 105% tempo to verify SM-2 1->6 day progression & maxCleanBpm update
	cleanReq2 := map[string]any{
		"mode":          "ladder",
		"barStart":      0,
		"barEnd":        3,
		"tempoPct":      105,
		"accuracy":      0.96,
		"timingDriftMs": 9.5,
		"barResults": []model.BarTakeResult{
			{MeasureIndex: 0, Accuracy: 0.96, TimingDriftMs: 9, PitchAccuracy: 0.97},
			{MeasureIndex: 1, Accuracy: 0.96, TimingDriftMs: 10, PitchAccuracy: 0.96},
			{MeasureIndex: 2, Accuracy: 0.96, TimingDriftMs: 9, PitchAccuracy: 0.98},
			{MeasureIndex: 3, Accuracy: 0.96, TimingDriftMs: 10, PitchAccuracy: 0.96},
		},
	}
	cleanBody2, _ := json.Marshal(cleanReq2)
	c2Resp, err := http.Post(ts.URL+"/api/songs/fixture-song/practice-log", "application/json", bytes.NewReader(cleanBody2))
	if err != nil {
		t.Fatalf("POST clean practice-log 2: %v", err)
	}
	c2Resp.Body.Close()
	if c2Resp.StatusCode != http.StatusCreated {
		t.Fatalf("clean practice-log 2 status=%d, want 201", c2Resp.StatusCode)
	}

	// 5. Verify GET /api/songs/fixture-song/mastery
	mResp, err := http.Get(ts.URL + "/api/songs/fixture-song/mastery")
	if err != nil {
		t.Fatalf("GET /api/songs/fixture-song/mastery: %v", err)
	}
	var masteryOut struct {
		Mastery  []model.MeasureMastery  `json:"mastery"`
		Sessions []model.PracticeSession `json:"sessions"`
	}
	if err := json.NewDecoder(mResp.Body).Decode(&masteryOut); err != nil {
		t.Fatalf("decode mastery: %v", err)
	}
	mResp.Body.Close()
	if mResp.StatusCode != http.StatusOK {
		t.Fatalf("GET mastery status=%d, want 200", mResp.StatusCode)
	}
	if len(masteryOut.Mastery) != 8 || len(masteryOut.Sessions) != 3 {
		t.Fatalf("expected 8 mastery records and 3 sessions, got mastery=%d sessions=%d", len(masteryOut.Mastery), len(masteryOut.Sessions))
	}

	byBar := make(map[int]model.MeasureMastery, len(masteryOut.Mastery))
	for _, m := range masteryOut.Mastery {
		byBar[m.MeasureIndex] = m
	}

	expectedCleanBPM := roundTo(song.Tempo*1.05, 1)
	for b := 0; b <= 3; b++ {
		m := byBar[b]
		if m.Repetitions != 2 || m.IntervalDays != 6 {
			t.Fatalf("bar %d expected SM-2 reps=2 interval=6, got reps=%d interval=%v", b, m.Repetitions, m.IntervalDays)
		}
		if m.MaxCleanBPM != expectedCleanBPM {
			t.Fatalf("bar %d expected maxCleanBpm=%v, got %v", b, expectedCleanBPM, m.MaxCleanBPM)
		}
		if m.EaseFactor <= 2.5 {
			t.Fatalf("bar %d expected easeFactor > 2.5, got %v", b, m.EaseFactor)
		}
	}
	for b := 4; b <= 7; b++ {
		m := byBar[b]
		if m.Repetitions != 0 || m.IntervalDays != 1 {
			t.Fatalf("weak bar %d expected reps=0 interval=1, got reps=%d interval=%v", b, m.Repetitions, m.IntervalDays)
		}
		if m.AccuracyEMA != 0.65 || m.MaxCleanBPM != 0 {
			t.Fatalf("weak bar %d expected accuracyEma=0.65 maxCleanBpm=0, got %+v", b, m)
		}
	}

	// 6. Verify GET /api/practice/queue?minutes=15 prioritizes the weak Bars 5-8 window (indices 4..7)
	qResp, err := http.Get(ts.URL + "/api/practice/queue?minutes=15")
	if err != nil {
		t.Fatalf("GET /api/practice/queue: %v", err)
	}
	var queue model.PracticeQueueResponse
	if err := json.NewDecoder(qResp.Body).Decode(&queue); err != nil {
		t.Fatalf("decode practice queue: %v", err)
	}
	qResp.Body.Close()
	if qResp.StatusCode != http.StatusOK {
		t.Fatalf("GET queue status=%d, want 200", qResp.StatusCode)
	}
	if len(queue.Items) == 0 || queue.TotalMinutes <= 0 || queue.TotalMinutes > 15 {
		t.Fatalf("unexpected queue budget/items: %+v", queue)
	}
	top := queue.Items[0]
	if top.SongID != "fixture-song" || top.BarStart != 4 || top.BarEnd != 7 {
		t.Fatalf("expected top queue item to be fixture-song Bars 5-8 (4..7), got %+v", top)
	}
	if top.AccuracyEMA != 0.65 || top.SuggestedTempoPct != 75 {
		t.Fatalf("unexpected top queue item metrics: %+v", top)
	}
}

func TestPopStandardsDistinctMetadataAndSourceViewer(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	ts, store := setupTestServer(t)

	// 1. Upload Pop Standards PDF
	pdfBytes := []byte("%PDF-1.4\n% pop standards source viewer test payload\n%%EOF\n")
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", "pop-acoustic-standards.pdf")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write(pdfBytes)
	_ = mw.Close()

	upResp, err := http.Post(ts.URL+"/api/songbooks/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatalf("POST /api/songbooks/upload: %v", err)
	}
	var book model.Songbook
	if err := json.NewDecoder(upResp.Body).Decode(&book); err != nil {
		t.Fatalf("decode songbook: %v", err)
	}
	upResp.Body.Close()
	if upResp.StatusCode != http.StatusCreated {
		t.Fatalf("upload status=%d, want 201", upResp.StatusCode)
	}

	// 2. Split multiple Pop Standards entries and verify distinct key, tempo, capo, tuning & chords
	cases := []struct {
		entryIndex int
		title      string
		key        string
		tempo      float64
		tuningID   string
		capo       int
		chords     []string
		startPage  int
		endPage    int
	}{
		{1, "Hotel California", "Bm", 75, "e-standard", 2, []string{"Bm", "F#7", "A", "E"}, 15, 27},
		{8, "Perfect", "G", 63, "e-standard", 1, []string{"G", "Em", "C", "D"}, 67, 72},
		{10, "The Sound of Silence", "Am", 106, "e-standard", 6, []string{"Am", "G", "F", "C"}, 82, 88},
		{14, "Time to Say Goodbye", "G", 68, "drop-d", 0, []string{"G", "Em", "C", "D"}, 113, 120},
	}

	var firstSongID string
	for _, tc := range cases {
		body, _ := json.Marshal(map[string]int{"entryIndex": tc.entryIndex})
		resp, err := http.Post(ts.URL+"/api/songbooks/"+book.ID+"/split", "application/json", bytes.NewReader(body))
		if err != nil {
			t.Fatalf("split %s: %v", tc.title, err)
		}
		var out struct {
			Song model.SongAST `json:"song"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode split %s: %v", tc.title, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("split %s status=%d, want 201", tc.title, resp.StatusCode)
		}
		s := out.Song
		if firstSongID == "" {
			firstSongID = s.ID
		}
		if s.Title != tc.title || s.KeySignature != tc.key || s.Tempo != tc.tempo || s.Tuning.ID != tc.tuningID || s.Capo != tc.capo {
			t.Fatalf("%s metadata mismatch: got key=%q tempo=%v tuning=%q capo=%d, want key=%q tempo=%v tuning=%q capo=%d",
				tc.title, s.KeySignature, s.Tempo, s.Tuning.ID, s.Capo, tc.key, tc.tempo, tc.tuningID, tc.capo)
		}
		if s.SourceDocument == nil || s.SourceDocument.Kind != "pdf" || s.SourceDocument.BookID != book.ID || s.SourceDocument.StartPage != tc.startPage || s.SourceDocument.EndPage != tc.endPage {
			t.Fatalf("%s unexpected sourceDocument: %+v", tc.title, s.SourceDocument)
		}
		if len(s.Sections) != 0 {
			t.Fatalf("%s expected 0 placeholder sections without Gemini transcription, got %d", tc.title, len(s.Sections))
		}
	}

	// 3. Verify GET /api/songs/{id}/source-info and GET /api/songs/{id}/source for split PDF
	infoResp, err := http.Get(ts.URL + "/api/songs/" + firstSongID + "/source-info")
	if err != nil {
		t.Fatalf("GET source-info: %v", err)
	}
	var info map[string]any
	if err := json.NewDecoder(infoResp.Body).Decode(&info); err != nil {
		t.Fatalf("decode source-info: %v", err)
	}
	infoResp.Body.Close()
	if infoResp.StatusCode != http.StatusOK || info["available"] != true || info["kind"] != "pdf" || info["filename"] != "pop-acoustic-standards.pdf" {
		t.Fatalf("unexpected source-info: status=%d body=%+v", infoResp.StatusCode, info)
	}
	if int(info["startPage"].(float64)) != 15 || int(info["endPage"].(float64)) != 27 {
		t.Fatalf("unexpected page range in source-info: %+v", info)
	}

	srcResp, err := http.Get(ts.URL + "/api/songs/" + firstSongID + "/source")
	if err != nil {
		t.Fatalf("GET source: %v", err)
	}
	gotPDF, _ := io.ReadAll(srcResp.Body)
	srcResp.Body.Close()
	if srcResp.StatusCode != http.StatusOK {
		t.Fatalf("GET source status=%d, want 200", srcResp.StatusCode)
	}
	if ct := srcResp.Header.Get("Content-Type"); ct != "application/pdf" {
		t.Fatalf("GET source Content-Type=%q, want application/pdf", ct)
	}
	if cd := srcResp.Header.Get("Content-Disposition"); !strings.Contains(cd, "inline") {
		t.Fatalf("GET source Content-Disposition=%q, want inline", cd)
	}
	if !bytes.Equal(gotPDF, pdfBytes) {
		t.Fatalf("GET source bytes mismatch: got %q, want %q", string(gotPDF), string(pdfBytes))
	}

	// 4. Verify legacy songbook track (nil SourceDocument, old placeholder defaults) resolves PDF & refreshes metadata
	legacySong := &model.SongAST{
		ID:            "legacy-perfect",
		Title:         "Perfect",
		Artist:        "Ed Sheeran",
		Source:        "songbook:pop-acoustic-standards.pdf (pp. 67-72)",
		Tempo:         96,
		TimeSignature: model.TimeSignature{Numerator: 4, Denominator: 4},
		KeySignature:  "C",
		Tuning:        model.StandardTunings["e-standard"],
		Capo:          0,
	}
	if _, err := store.SaveSong(t.Context(), legacySong); err != nil {
		t.Fatalf("save legacy song: %v", err)
	}
	if err := store.RefreshPopAcousticDefaults(t.Context()); err != nil {
		t.Fatalf("RefreshPopAcousticDefaults: %v", err)
	}
	refreshed, err := store.GetSong(t.Context(), "legacy-perfect")
	if err != nil {
		t.Fatalf("GetSong legacy-perfect: %v", err)
	}
	if refreshed.KeySignature != "G" || refreshed.Tempo != 63 || refreshed.Capo != 1 {
		t.Fatalf("expected refreshed Perfect metadata (G, 63, capo 1), got key=%q tempo=%v capo=%d", refreshed.KeySignature, refreshed.Tempo, refreshed.Capo)
	}

	legInfoResp, err := http.Get(ts.URL + "/api/songs/legacy-perfect/source-info")
	if err != nil {
		t.Fatalf("GET legacy source-info: %v", err)
	}
	var legInfo map[string]any
	_ = json.NewDecoder(legInfoResp.Body).Decode(&legInfo)
	legInfoResp.Body.Close()
	if legInfoResp.StatusCode != http.StatusOK || legInfo["available"] != true || legInfo["kind"] != "pdf" || int(legInfo["startPage"].(float64)) != 67 || int(legInfo["endPage"].(float64)) != 72 {
		t.Fatalf("unexpected legacy source-info: status=%d body=%+v", legInfoResp.StatusCode, legInfo)
	}

	// 5. Verify multipart MusicXML upload preserves original bytes and serves them via /source
	mxmlBytes := []byte(`<?xml version="1.0" encoding="UTF-8"?><score-partwise><work><work-title>Upload Test Chart</work-title></work><part id="P1"><measure number="1"></measure></part></score-partwise>`)
	var mxmlBuf bytes.Buffer
	mxmlMW := multipart.NewWriter(&mxmlBuf)
	mxmlFW, _ := mxmlMW.CreateFormFile("file", "upload-test.musicxml")
	_, _ = mxmlFW.Write(mxmlBytes)
	_ = mxmlMW.Close()

	mxmlResp, err := http.Post(ts.URL+"/api/songs", mxmlMW.FormDataContentType(), &mxmlBuf)
	if err != nil {
		t.Fatalf("POST multipart musicxml: %v", err)
	}
	var importedSong model.SongAST
	_ = json.NewDecoder(mxmlResp.Body).Decode(&importedSong)
	mxmlResp.Body.Close()
	if mxmlResp.StatusCode != http.StatusCreated || importedSong.SourceDocument == nil || importedSong.SourceDocument.Kind != "musicxml" {
		t.Fatalf("unexpected musicxml upload: status=%d song=%+v", mxmlResp.StatusCode, importedSong)
	}

	mxmlSrcResp, err := http.Get(ts.URL + "/api/songs/" + importedSong.ID + "/source")
	if err != nil {
		t.Fatalf("GET musicxml source: %v", err)
	}
	gotMXML, _ := io.ReadAll(mxmlSrcResp.Body)
	mxmlSrcResp.Body.Close()
	if mxmlSrcResp.StatusCode != http.StatusOK || !bytes.Equal(gotMXML, mxmlBytes) {
		t.Fatalf("musicxml source mismatch: status=%d body=%q", mxmlSrcResp.StatusCode, string(gotMXML))
	}
}

func TestSettingsEndpointsAndTranscribeGuard(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	t.Setenv("GEMINI_OMR_MODEL", "")
	ts, _ := setupTestServer(t)

	// 1. Default state: no key
	resp, err := http.Get(ts.URL + "/api/settings")
	if err != nil {
		t.Fatalf("GET /api/settings: %v", err)
	}
	var st settingsStatusResponse
	_ = json.NewDecoder(resp.Body).Decode(&st)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || st.HasGeminiAPIKey || st.KeySource != "none" || st.GeminiModel != "gemini-4-hydrogen" {
		t.Fatalf("unexpected default settings: status=%d body=%+v", resp.StatusCode, st)
	}

	// 2. Transcribe without API key returns 400
	trResp, err := http.Post(ts.URL+"/api/songs/fixture-song/transcribe", "application/json", nil)
	if err != nil {
		t.Fatalf("POST transcribe: %v", err)
	}
	trResp.Body.Close()
	if trResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("transcribe without key status=%d, want 400", trResp.StatusCode)
	}

	// 3. Env key detected without leaking raw key
	t.Setenv("GEMINI_API_KEY", "super-secret-env-key")
	envResp, err := http.Get(ts.URL + "/api/settings")
	if err != nil {
		t.Fatalf("GET /api/settings (env): %v", err)
	}
	envRaw, _ := io.ReadAll(envResp.Body)
	envResp.Body.Close()
	if strings.Contains(string(envRaw), "super-secret-env-key") {
		t.Fatalf("settings leaked env API key: %s", string(envRaw))
	}
	var envSt settingsStatusResponse
	_ = json.Unmarshal(envRaw, &envSt)
	if !envSt.HasGeminiAPIKey || envSt.KeySource != "env" {
		t.Fatalf("expected env keySource, got %+v", envSt)
	}

	// 4. PUT /api/settings overrides env key with DB key and updates model (never leaks raw key)
	putBody := `{"geminiApiKey":"db-secret-api-key","geminiModel":"gemini-4-neon"}`
	putReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/settings", strings.NewReader(putBody))
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil {
		t.Fatalf("PUT /api/settings: %v", err)
	}
	putRaw, _ := io.ReadAll(putResp.Body)
	putResp.Body.Close()
	if putResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT settings status=%d, want 200", putResp.StatusCode)
	}
	if strings.Contains(string(putRaw), "db-secret-api-key") {
		t.Fatalf("PUT settings leaked db API key: %s", string(putRaw))
	}
	var dbSt settingsStatusResponse
	_ = json.Unmarshal(putRaw, &dbSt)
	if !dbSt.HasGeminiAPIKey || dbSt.KeySource != "db" || dbSt.GeminiModel != "gemini-4-neon" {
		t.Fatalf("unexpected db settings: %+v", dbSt)
	}

	// 5. Clearing DB key falls back to env
	clearReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/settings", strings.NewReader(`{"geminiApiKey":""}`))
	clearReq.Header.Set("Content-Type", "application/json")
	clearResp, err := http.DefaultClient.Do(clearReq)
	if err != nil {
		t.Fatalf("PUT /api/settings (clear): %v", err)
	}
	var clearedSt settingsStatusResponse
	_ = json.NewDecoder(clearResp.Body).Decode(&clearedSt)
	clearResp.Body.Close()
	if clearedSt.KeySource != "env" || clearedSt.GeminiModel != "gemini-4-neon" {
		t.Fatalf("expected fallback to env after clearing db key, got %+v", clearedSt)
	}
}

func buildTestMultiPagePDF(numPages int) []byte {
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")
	offsets := make([]int, 0, numPages+3)
	writeObj := func(objNum int, body string) {
		offsets = append(offsets, buf.Len())
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", objNum, body)
	}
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

func hasPopplerSplitTools() bool {
	hasSep := false
	if _, err := os.Stat("/opt/homebrew/bin/pdfseparate"); err == nil {
		hasSep = true
	} else if _, err := exec.LookPath("pdfseparate"); err == nil {
		hasSep = true
	}
	hasUnite := false
	if _, err := os.Stat("/opt/homebrew/bin/pdfunite"); err == nil {
		hasUnite = true
	} else if _, err := exec.LookPath("pdfunite"); err == nil {
		hasUnite = true
	}
	return hasSep && hasUnite
}

func TestFocusedPDFSplitAndLazySplit(t *testing.T) {
	if !hasPopplerSplitTools() {
		t.Skip("pdfseparate/pdfunite not installed on host")
	}
	t.Setenv("GEMINI_API_KEY", "")
	ts, store := setupTestServer(t)

	// Upload a real 5-page PDF songbook
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "real-5page-book.pdf")
	_, _ = fw.Write(buildTestMultiPagePDF(5))
	_ = mw.Close()

	upResp, err := http.Post(ts.URL+"/api/songbooks/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatalf("upload 5-page book: %v", err)
	}
	var book model.Songbook
	_ = json.NewDecoder(upResp.Body).Decode(&book)
	upResp.Body.Close()
	if upResp.StatusCode != http.StatusCreated || book.PageCount != 5 {
		t.Fatalf("unexpected uploaded 5-page book: status=%d book=%+v", upResp.StatusCode, book)
	}

	// Update TOC with 2 focused song ranges
	tocBody, _ := json.Marshal(map[string]any{
		"toc": []model.SongbookTOCEntry{
			{Title: "First Tune", Artist: "Tester", StartPage: 2, EndPage: 3, KeySignature: "G", Tempo: 90, TuningID: "e-standard"},
			{Title: "Second Tune", Artist: "Tester", StartPage: 4, EndPage: 5, KeySignature: "C", Tempo: 100, TuningID: "e-standard"},
		},
	})
	tocReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/songbooks/"+book.ID+"/toc", bytes.NewReader(tocBody))
	tocReq.Header.Set("Content-Type", "application/json")
	tocResp, _ := http.DefaultClient.Do(tocReq)
	tocResp.Body.Close()
	if tocResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT toc status=%d, want 200", tocResp.StatusCode)
	}

	// Split First Tune (pages 2..3 -> focused 2-page PDF)
	splitResp, err := http.Post(ts.URL+"/api/songbooks/"+book.ID+"/split", "application/json", strings.NewReader(`{"entryIndex":0}`))
	if err != nil {
		t.Fatalf("split First Tune: %v", err)
	}
	var splitOut struct {
		Song        model.SongAST `json:"song"`
		Transcribed bool          `json:"transcribed"`
	}
	_ = json.NewDecoder(splitResp.Body).Decode(&splitOut)
	splitResp.Body.Close()
	if splitResp.StatusCode != http.StatusCreated {
		t.Fatalf("split status=%d, want 201", splitResp.StatusCode)
	}
	sd := splitOut.Song.SourceDocument
	if sd == nil || sd.Filename != "first-tune-pp2-3.pdf" || sd.StartPage != 1 || sd.EndPage != 2 || sd.PageCount != 2 {
		t.Fatalf("expected focused SourceDocument (first-tune-pp2-3.pdf, pp 1..2), got %+v", sd)
	}

	// Verify /source-info reports focused=true and originalRange="pp. 2–3"
	infoResp, _ := http.Get(ts.URL + "/api/songs/" + splitOut.Song.ID + "/source-info")
	var info songSourceInfoResponse
	_ = json.NewDecoder(infoResp.Body).Decode(&info)
	infoResp.Body.Close()
	if !info.Available || !info.Focused || info.PageCount != 2 || info.OriginalRange != "pp. 2–3" {
		t.Fatalf("unexpected focused source-info: %+v", info)
	}

	// Verify /source serves a valid 2-page PDF
	srcResp, _ := http.Get(ts.URL + "/api/songs/" + splitOut.Song.ID + "/source")
	pdfBytes, _ := io.ReadAll(srcResp.Body)
	srcResp.Body.Close()
	tmpPDF := filepath.Join(t.TempDir(), "downloaded.pdf")
	_ = os.WriteFile(tmpPDF, pdfBytes, 0o644)
	if got := pdfomr.DetectPageCount(tmpPDF); got != 2 {
		t.Fatalf("served focused PDF pageCount=%d, want 2", got)
	}

	// Verify lazy splitting for a legacy song pointing to pages 4..5 of the same book
	legacy := &model.SongAST{
		ID:            "legacy-second-tune",
		Title:         "Second Tune",
		Artist:        "Tester",
		Source:        "songbook:real-5page-book.pdf (pp. 4-5)",
		Tempo:         100,
		TimeSignature: model.TimeSignature{Numerator: 4, Denominator: 4},
		KeySignature:  "C",
		Tuning:        model.StandardTunings["e-standard"],
	}
	if _, err := store.SaveSong(t.Context(), legacy); err != nil {
		t.Fatalf("save legacy song: %v", err)
	}

	lazyResp, _ := http.Get(ts.URL + "/api/songs/legacy-second-tune/source-info")
	var lazyInfo songSourceInfoResponse
	_ = json.NewDecoder(lazyResp.Body).Decode(&lazyInfo)
	lazyResp.Body.Close()
	if !lazyInfo.Available || !lazyInfo.Focused || lazyInfo.Filename != "second-tune-pp4-5.pdf" || lazyInfo.PageCount != 2 || lazyInfo.OriginalRange != "pp. 4–5" {
		t.Fatalf("expected lazy-split focused PDF for legacy song, got %+v", lazyInfo)
	}
}

func TestMultiProviderSettingsAndSaaSAuthGuard(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	t.Setenv("ANTHROPIC_API_KEY", "")
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("QUIVER_KMS_KEY", "local-test-encryption-key")

	// 1. Local mode with QUIVER_KMS_KEY encrypts keys in SQLite and switches providers cleanly.
	ts, store := setupTestServer(t)

	putBody := `{"activeProvider":"claude","claudeApiKey":"sk-ant-secret-999","claudeModel":"claude-opus-4-6","openaiApiKey":"sk-openai-777","openaiModel":"gpt-4.1-mini"}`
	req, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/settings", strings.NewReader(putBody))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("PUT /api/settings: %v", err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("PUT settings status=%d, want 200: %s", resp.StatusCode, string(raw))
	}
	if strings.Contains(string(raw), "sk-ant-secret-999") || strings.Contains(string(raw), "sk-openai-777") {
		t.Fatalf("settings response leaked raw API key: %s", string(raw))
	}
	var st settingsStatusResponse
	_ = json.Unmarshal(raw, &st)
	if !st.HasClaudeAPIKey || !st.HasOpenAIAPIKey || st.ActiveProvider != "claude" || st.ActiveModel != "claude-opus-4-6" || st.KeyStorageMode != "sqlite-encrypted" || st.KeySource != "db" {
		t.Fatalf("unexpected multi-provider settings: %+v", st)
	}

	// Verify stored value in SQLite is encrypted (does not contain plaintext).
	storedVal, err := store.GetSetting(t.Context(), settingClaudeAPIKey)
	if err != nil {
		t.Fatalf("GetSetting claude_api_key: %v", err)
	}
	if !strings.HasPrefix(storedVal, encryptedSettingPrefix) || strings.Contains(storedVal, "sk-ant-secret-999") {
		t.Fatalf("expected encrypted SQLite value, got %q", storedVal)
	}

	// 2. SaaS mode: GET /api/settings reports unauthenticated, PUT /api/settings returns 401 without valid Firebase Bearer token.
	saasDir := t.TempDir()
	saasStore, err := db.Open(filepath.Join(saasDir, "saas.db"))
	if err != nil {
		t.Fatalf("open saas db: %v", err)
	}
	defer saasStore.Close()
	saasSrv, err := NewServer(saasStore, saasDir, "saas")
	if err != nil {
		t.Fatalf("NewServer(saas): %v", err)
	}
	saasTS := httptest.NewServer(saasSrv.Handler())
	defer saasTS.Close()

	getResp, err := http.Get(saasTS.URL + "/api/settings")
	if err != nil {
		t.Fatalf("GET saas /api/settings: %v", err)
	}
	var saasSt settingsStatusResponse
	_ = json.NewDecoder(getResp.Body).Decode(&saasSt)
	getResp.Body.Close()
	if saasSt.Mode != "saas" || saasSt.Authenticated || saasSt.KeyStorageMode != "firestore-encrypted" || saasSt.HasGeminiAPIKey {
		t.Fatalf("unexpected unauthenticated saas settings: %+v", saasSt)
	}

	unauthPut, _ := http.NewRequest(http.MethodPut, saasTS.URL+"/api/settings", strings.NewReader(`{"activeProvider":"openai"}`))
	unauthPut.Header.Set("Content-Type", "application/json")
	unauthResp, err := http.DefaultClient.Do(unauthPut)
	if err != nil {
		t.Fatalf("PUT saas /api/settings: %v", err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated saas PUT settings status=%d, want 401", unauthResp.StatusCode)
	}
}

func TestLibraryPrefsAndSaaSPublicLibraryAuthGuards(t *testing.T) {
	// 1. Local mode: GET /api/library/prefs + PUT /api/library/prefs round-trip
	ts, _ := setupTestServer(t)

	initResp, err := http.Get(ts.URL + "/api/library/prefs")
	if err != nil {
		t.Fatalf("GET /api/library/prefs: %v", err)
	}
	var initPrefs model.UserLibraryPrefs
	if err := json.NewDecoder(initResp.Body).Decode(&initPrefs); err != nil {
		t.Fatalf("decode initial prefs: %v", err)
	}
	initResp.Body.Close()
	if initResp.StatusCode != http.StatusOK || len(initPrefs.FavoriteSongIDs) != 0 || len(initPrefs.Folders) != 0 {
		t.Fatalf("unexpected initial prefs: status=%d prefs=%+v", initResp.StatusCode, initPrefs)
	}

	putBody := `{
		"favoriteSongIds": ["fixture-song", "fixture-song"],
		"folders": [
			{"name": "Fingerstyle Gems", "color": "#f59e0b", "songIds": ["fixture-song"]}
		]
	}`
	putReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/library/prefs", strings.NewReader(putBody))
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil {
		t.Fatalf("PUT /api/library/prefs: %v", err)
	}
	var savedPrefs model.UserLibraryPrefs
	if err := json.NewDecoder(putResp.Body).Decode(&savedPrefs); err != nil {
		t.Fatalf("decode saved prefs: %v", err)
	}
	putResp.Body.Close()
	if putResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT /api/library/prefs status=%d, want 200", putResp.StatusCode)
	}
	if len(savedPrefs.FavoriteSongIDs) != 1 || savedPrefs.FavoriteSongIDs[0] != "fixture-song" {
		t.Fatalf("expected deduplicated favorites [fixture-song], got %+v", savedPrefs.FavoriteSongIDs)
	}
	if len(savedPrefs.Folders) != 1 || savedPrefs.Folders[0].ID == "" || savedPrefs.Folders[0].Name != "Fingerstyle Gems" || savedPrefs.Folders[0].Color != "#f59e0b" {
		t.Fatalf("unexpected saved folders: %+v", savedPrefs.Folders)
	}

	getResp, err := http.Get(ts.URL + "/api/library/prefs")
	if err != nil {
		t.Fatalf("GET /api/library/prefs (after save): %v", err)
	}
	var loadedPrefs model.UserLibraryPrefs
	if err := json.NewDecoder(getResp.Body).Decode(&loadedPrefs); err != nil {
		t.Fatalf("decode loaded prefs: %v", err)
	}
	getResp.Body.Close()
	if getResp.StatusCode != http.StatusOK || len(loadedPrefs.FavoriteSongIDs) != 1 || len(loadedPrefs.Folders) != 1 || loadedPrefs.Folders[0].ID != savedPrefs.Folders[0].ID {
		t.Fatalf("round-trip prefs mismatch: status=%d loaded=%+v", getResp.StatusCode, loadedPrefs)
	}

	// 2. SaaS mode: public reads succeed (200), unauthenticated mutations return 401
	saasDir := t.TempDir()
	saasStore, err := db.Open(filepath.Join(saasDir, "saas.db"))
	if err != nil {
		t.Fatalf("open saas db: %v", err)
	}
	defer saasStore.Close()
	saasSrv, err := NewServer(saasStore, saasDir, "saas")
	if err != nil {
		t.Fatalf("NewServer(saas): %v", err)
	}
	saasTS := httptest.NewServer(saasSrv.Handler())
	defer saasTS.Close()

	// Logged-out GET /api/songs -> 200
	songsResp, err := http.Get(saasTS.URL + "/api/songs")
	if err != nil {
		t.Fatalf("GET saas /api/songs: %v", err)
	}
	var saasSongs []model.SongSummary
	_ = json.NewDecoder(songsResp.Body).Decode(&saasSongs)
	songsResp.Body.Close()
	if songsResp.StatusCode != http.StatusOK || len(saasSongs) == 0 {
		t.Fatalf("expected public saas GET /api/songs 200 with seeded songs, got status=%d len=%d", songsResp.StatusCode, len(saasSongs))
	}

	// Logged-out GET /api/library/prefs -> 200 empty prefs (never 401)
	saasPrefsResp, err := http.Get(saasTS.URL + "/api/library/prefs")
	if err != nil {
		t.Fatalf("GET saas /api/library/prefs: %v", err)
	}
	var saasPrefs model.UserLibraryPrefs
	_ = json.NewDecoder(saasPrefsResp.Body).Decode(&saasPrefs)
	saasPrefsResp.Body.Close()
	if saasPrefsResp.StatusCode != http.StatusOK || len(saasPrefs.FavoriteSongIDs) != 0 || len(saasPrefs.Folders) != 0 {
		t.Fatalf("expected unauthenticated saas GET /api/library/prefs 200 empty, got status=%d prefs=%+v", saasPrefsResp.StatusCode, saasPrefs)
	}

	// Logged-out POST /api/songs -> 401
	createResp, err := http.Post(saasTS.URL+"/api/songs", "application/json", strings.NewReader(`{"title":"Unauthorized Song","artist":"Anon"}`))
	if err != nil {
		t.Fatalf("POST saas /api/songs: %v", err)
	}
	createResp.Body.Close()
	if createResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated saas POST /api/songs status=%d, want 401", createResp.StatusCode)
	}

	// Logged-out POST /api/songbooks/upload -> 401
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "test.pdf")
	_, _ = fw.Write([]byte("%PDF-1.4\n%%EOF\n"))
	_ = mw.Close()
	upResp, err := http.Post(saasTS.URL+"/api/songbooks/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatalf("POST saas /api/songbooks/upload: %v", err)
	}
	upResp.Body.Close()
	if upResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated saas POST /api/songbooks/upload status=%d, want 401", upResp.StatusCode)
	}

	// Logged-out PUT /api/library/prefs -> 401
	unauthPrefsReq, _ := http.NewRequest(http.MethodPut, saasTS.URL+"/api/library/prefs", strings.NewReader(putBody))
	unauthPrefsReq.Header.Set("Content-Type", "application/json")
	unauthPrefsResp, err := http.DefaultClient.Do(unauthPrefsReq)
	if err != nil {
		t.Fatalf("PUT saas /api/library/prefs: %v", err)
	}
	unauthPrefsResp.Body.Close()
	if unauthPrefsResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated saas PUT /api/library/prefs status=%d, want 401", unauthPrefsResp.StatusCode)
	}
}
