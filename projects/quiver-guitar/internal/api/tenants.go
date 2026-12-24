package api

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

const signInRequiredCode = "sign_in_required"

var safeUID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// tenant is one signed-in user's private vault. It is a complete Server with its own
// database and files, so a handler has no path to another user's data.
type tenant struct {
	srv          *Server
	mux          http.Handler
	snapshotPath string
	persistMu    sync.Mutex
	saved        fileVersion
	retire       func()
}

// fileVersion spots a snapshot written by someone else, which happens while a deploy has
// two instances running.
type fileVersion struct {
	modTime int64
	size    int64
}

var errVaultMoved = errors.New("vault was saved by another instance")

func versionOf(path string) (fileVersion, error) {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return fileVersion{}, nil
	}
	if err != nil {
		return fileVersion{}, err
	}
	return fileVersion{modTime: info.ModTime().UnixNano(), size: info.Size()}, nil
}

// tenants opens vaults on first use and keeps them for the life of the process.
// The database runs from local disk and is snapshotted to FilesDir, which on Cloud Run
// is a mounted bucket. One process must own a vault at a time (max-instances=1).
type tenants struct {
	base *Server
	mu   sync.Mutex
	open map[string]*tenant
}

func (t *tenants) get(uid string) (*tenant, error) {
	if !safeUID.MatchString(uid) {
		return nil, errors.New("invalid user id")
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if existing, ok := t.open[uid]; ok {
		return existing, nil
	}

	userFiles := filepath.Join(t.base.FilesDir, "users", uid)
	localDB := filepath.Join(t.base.DataDir, "tenants", uid, "vault.db")
	snapshot := filepath.Join(userFiles, "vault.db")
	for _, dir := range []string{userFiles, filepath.Dir(localDB)} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("prepare vault directory: %w", err)
		}
	}
	saved, err := versionOf(snapshot)
	if err != nil {
		return nil, fmt.Errorf("read vault: %w", err)
	}
	if err := restoreSnapshot(snapshot, localDB); err != nil {
		return nil, err
	}
	store, err := db.OpenShared(localDB)
	if err != nil {
		return nil, fmt.Errorf("open vault: %w", err)
	}

	created := &tenant{snapshotPath: snapshot, saved: saved}
	created.retire = func() {
		t.mu.Lock()
		defer t.mu.Unlock()
		if t.open[uid] == created {
			delete(t.open, uid)
		}
	}
	created.srv = &Server{
		Store:              store,
		Shares:             t.base.Shares,
		Singalongs:         t.base.Singalongs,
		DataDir:            userFiles,
		Mode:               t.base.Mode,
		FirebaseProjectID:  t.base.FirebaseProjectID,
		KMSKey:             t.base.KMSKey,
		KeyVault:           t.base.KeyVault,
		LibraryStore:       t.base.LibraryStore,
		Uploads:            t.base.Uploads,
		transcribeProgress: make(map[string]pdfomr.OMRProgress),
		persist:            created.persist,
	}
	created.mux = created.srv.vaultRoutes()
	t.open[uid] = created
	return created, nil
}

func restoreSnapshot(snapshot, localDB string) error {
	// The snapshot is the record. A local copy here belongs to a retired vault.
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if err := os.Remove(localDB + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	// Any failure other than "never saved" must stop here: opening an empty vault
	// would overwrite the real snapshot on the next write.
	if err := copyFile(snapshot, localDB); err != nil && !errors.Is(err, os.ErrNotExist) {
		_ = os.Remove(localDB)
		return fmt.Errorf("restore vault: %w", err)
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func (t *tenant) persist() error {
	t.persistMu.Lock()
	defer t.persistMu.Unlock()

	current, err := versionOf(t.snapshotPath)
	if err != nil {
		return err
	}
	if current != t.saved {
		t.retire()
		return errVaultMoved
	}
	tmp, err := os.MkdirTemp("", "vault-snapshot-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	local := filepath.Join(tmp, "vault.db")
	if err := t.srv.Store.SnapshotTo(local); err != nil {
		return err
	}
	pending := t.snapshotPath + ".pending"
	if err := copyFile(local, pending); err != nil {
		return err
	}
	if err := os.Rename(pending, t.snapshotPath); err != nil {
		return err
	}
	t.saved, err = versionOf(t.snapshotPath)
	return err
}

// ServeHTTP holds the response to a write until the vault is saved, so a client never
// sees success for a change that would be lost with the instance.
func (t *tenant) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		t.mux.ServeHTTP(w, r)
		return
	}
	buffered := &bufferedResponse{header: w.Header(), status: http.StatusOK}
	t.mux.ServeHTTP(buffered, r)
	if buffered.status < 400 {
		if err := t.persist(); err != nil {
			log.Printf("saas: vault snapshot failed: %v", err)
			writeError(w, http.StatusInternalServerError, "Your change could not be saved. Try again.")
			return
		}
	}
	w.WriteHeader(buffered.status)
	_, _ = w.Write(buffered.body.Bytes())
}

type bufferedResponse struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (b *bufferedResponse) Header() http.Header         { return b.header }
func (b *bufferedResponse) WriteHeader(status int)      { b.status = status }
func (b *bufferedResponse) Write(p []byte) (int, error) { return b.body.Write(p) }

// publicRoutes is everything a signed-out visitor can reach. The base store behind it
// holds only the embedded public domain songs. Add a route here only if its response is
// safe to show to anyone.
func (s *Server) publicRoutes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/songs", s.handleListSongs)
	mux.HandleFunc("GET /api/songs/{id}", s.handleGetSong)
	mux.HandleFunc("GET /api/profile", s.handleGetProfile)
	mux.HandleFunc("GET /api/settings", s.handleGetSettings)
	mux.HandleFunc("GET /api/library/prefs", s.handleGetLibraryPrefs)
	mux.HandleFunc("GET /api/voicings", s.handleListVoicings)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeSignInRequired(w, "Sign in to do that.")
	})
	return mux
}

func writeSignInRequired(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusUnauthorized, map[string]string{"error": msg, "code": signInRequiredCode})
}
