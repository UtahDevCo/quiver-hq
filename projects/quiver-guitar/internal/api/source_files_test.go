package api

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func pdfForm(name, content string) (string, *bytes.Buffer) {
	var buf bytes.Buffer
	form := multipart.NewWriter(&buf)
	part, _ := form.CreateFormFile("file", name)
	_, _ = io.WriteString(part, content)
	_ = form.Close()
	return form.FormDataContentType(), &buf
}

func TestSongOriginalCanBeReplacedAndRemoved(t *testing.T) {
	ts := startHosted(t, t.TempDir())
	const path = "/api/songs/amazing-grace/source"
	const pdf = "%PDF-1.4\nprivate page"

	contentType, body := pdfForm("mine.pdf", pdf)
	if status, _ := call(t, ts, "", http.MethodPut, path, contentType, body); status != http.StatusUnauthorized {
		t.Fatalf("visitor attach: got %d, want 401", status)
	}
	contentType, body = pdfForm("fake.pdf", "hello")
	if status, _ := call(t, ts, "ann", http.MethodPut, path, contentType, body); status != http.StatusBadRequest {
		t.Fatalf("attach of a non-PDF: got %d, want 400", status)
	}
	contentType, body = pdfForm("mine.pdf", pdf)
	if status, raw := call(t, ts, "ann", http.MethodPut, path, contentType, body); status != http.StatusOK {
		t.Fatalf("attach: %d %s", status, raw)
	}
	if status, raw := call(t, ts, "ann", http.MethodGet, path, "", nil); status != http.StatusOK || string(raw) != pdf {
		t.Fatalf("owner read: %d %q", status, raw)
	}
	if status, raw := call(t, ts, "bob", http.MethodGet, path, "", nil); status != http.StatusNotFound || strings.Contains(string(raw), "private") {
		t.Fatalf("another user read: %d %q", status, raw)
	}

	status, raw := call(t, ts, "ann", http.MethodDelete, path, "", nil)
	var song model.SongAST
	if err := json.Unmarshal(raw, &song); err != nil || status != http.StatusOK || song.SourceDocument != nil {
		t.Fatalf("remove: %d %s", status, raw)
	}
	if status, _ := call(t, ts, "ann", http.MethodGet, path, "", nil); status != http.StatusNotFound {
		t.Fatalf("read after remove: got %d, want 404", status)
	}
}

func TestLargeOriginalComesInPieces(t *testing.T) {
	content := bytes.Repeat([]byte("0123456789abcdef"), filePieceBytes/16)
	content = append(content, "tail"...)
	var got []byte
	for len(got) < len(content) {
		rec := httptest.NewRecorder()
		serveFilePiece(rec, bytes.NewReader(content), int64(len(content)), strconv.Itoa(len(got)))
		if rec.Code != http.StatusOK || rec.Header().Get("X-File-Size") != strconv.Itoa(len(content)) || rec.Body.Len() == 0 {
			t.Fatalf("piece at %d: %d, %v", len(got), rec.Code, rec.Header())
		}
		got = append(got, rec.Body.Bytes()...)
	}
	if !bytes.Equal(got, content) {
		t.Fatal("pieces don't add up to the file")
	}
}
