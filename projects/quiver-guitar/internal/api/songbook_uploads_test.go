package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/saas"
)

func TestLargeSongbookGoesThroughTheBucket(t *testing.T) {
	files := t.TempDir()
	var object, size, origin string
	bucket := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer service-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		object, size, origin = r.URL.Query().Get("name"), r.Header.Get("X-Upload-Content-Length"), r.Header.Get("Origin")
		w.Header().Set("Location", "https://storage.test/session")
	}))
	defer bucket.Close()
	ts := startHostedWith(t, files, func(s *Server) {
		s.Uploads = &saas.GCSUploads{
			Bucket: "media", BaseURL: bucket.URL,
			AccessToken: func(context.Context) (string, error) { return "service-token", nil },
		}
	})
	start := func(user, body string) (int, map[string]string) {
		status, raw := call(t, ts, user, http.MethodPost, "/api/songbooks/uploads", "application/json", strings.NewReader(body))
		var out map[string]string
		_ = json.Unmarshal(raw, &out)
		return status, out
	}

	if status, _ := start("", `{"size":100}`); status != http.StatusUnauthorized {
		t.Fatalf("signed-out start: %d", status)
	}
	if status, _ := start("ann", `{"size":1073741825}`); status != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized start: %d", status)
	}
	status, session := start("ann", `{"size":100}`)
	if status != http.StatusOK || session["uploadUrl"] != "https://storage.test/session" {
		t.Fatalf("start: %d %v", status, session)
	}
	if object != "users/ann/incoming/"+session["id"]+".pdf" || size != "100" || origin != "" {
		t.Fatalf("session opened for %q, %q bytes, origin %q", object, size, origin)
	}

	finish := func(user, id string) (int, []byte) {
		return call(t, ts, user, http.MethodPost, "/api/songbooks/uploads/"+id+"/finish", "application/json", strings.NewReader(`{"filename":"My Book.pdf"}`))
	}
	if status, _ := finish("ann", session["id"]); status != http.StatusNotFound {
		t.Fatalf("finish before the file arrived: %d", status)
	}
	arrived := filepath.Join(files, filepath.FromSlash(object))
	if err := os.WriteFile(arrived, []byte("%PDF-1.4 /Type /Page "), 0o600); err != nil {
		t.Fatal(err)
	}
	if status, _ := finish("bob", session["id"]); status != http.StatusNotFound {
		t.Fatalf("another account finished the upload: %d", status)
	}
	status, raw := finish("ann", session["id"])
	var book model.Songbook
	if err := json.Unmarshal(raw, &book); err != nil || status != http.StatusCreated || book.Filename != "My Book.pdf" {
		t.Fatalf("finish: %d %s", status, raw)
	}
	if _, err := os.Stat(filepath.Join(files, "users", "ann", "songbooks", book.ID, "source.pdf")); err != nil {
		t.Fatal(err)
	}

	_, session = start("ann", `{"size":100}`)
	fake := filepath.Join(files, filepath.FromSlash(object))
	if err := os.WriteFile(fake, []byte("not a pdf"), 0o600); err != nil {
		t.Fatal(err)
	}
	if status, _ := finish("ann", session["id"]); status != http.StatusBadRequest {
		t.Fatalf("finish with a file that isn't a PDF: %d", status)
	}
	if _, err := os.Stat(fake); !os.IsNotExist(err) {
		t.Fatalf("rejected upload was kept: %v", err)
	}
}
