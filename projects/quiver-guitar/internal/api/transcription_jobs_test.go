package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

const onePagePDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
	"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"

func TestStopATranscription(t *testing.T) {
	if _, err := exec.LookPath("pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	asked := make(chan string, 8)
	provider := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		asked <- string(body)
		<-r.Context().Done()
	}))
	defer provider.Close()
	t.Setenv("GEMINI_API_BASE_URL", provider.URL)
	t.Setenv("GEMINI_API_KEY", "key")
	ts, _ := setupTestServer(t)

	path := "/api/songs/fixture-song/transcribe"
	send := func(method, path, body string) (int, string) {
		status, raw := call(t, ts, "", method, path, "application/json", strings.NewReader(body))
		return status, string(raw)
	}
	contentType, form := pdfForm("mine.pdf", onePagePDF)
	if status, raw := call(t, ts, "", http.MethodPut, "/api/songs/fixture-song/source", contentType, form); status != http.StatusOK {
		t.Fatalf("attach: %d %s", status, raw)
	}
	if status, _ := send(http.MethodDelete, path, ""); status != http.StatusNoContent {
		t.Fatalf("stopping nothing: %d", status)
	}
	if status, _ := send(http.MethodPost, path+"?async=1", fmt.Sprintf(`{"note":%q}`, strings.Repeat("a", 501))); status != http.StatusBadRequest {
		t.Fatalf("a long note: %d", status)
	}
	if status, body := send(http.MethodPost, path+"?async=1", `{"note":"The capo is on 4"}`); status != http.StatusAccepted {
		t.Fatalf("start: %d %s", status, body)
	}
	if prompt := <-asked; !strings.Contains(prompt, "The capo is on 4") {
		t.Error("the note never reached the AI")
	}
	if status, body := send(http.MethodDelete, path, ""); status != http.StatusNoContent {
		t.Fatalf("stop: %d %s", status, body)
	}
	_, raw := send(http.MethodGet, path+"/progress", "")
	var p pdfomr.OMRProgress
	if err := json.Unmarshal([]byte(raw), &p); err != nil || p.Status != "stopped" || p.Error != "" {
		t.Fatalf("after stopping: %+v %v", p, err)
	}
	if status, _ := send(http.MethodPost, path+"?async=1", `{"fresh":true}`); status != http.StatusAccepted {
		t.Fatalf("starting again: %d", status)
	}
	<-asked
	send(http.MethodDelete, path, "")
}
