package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
	"github.com/quiver-hq/quiver-guitar/internal/saas"
	"github.com/quiver-hq/quiver-guitar/internal/webembed"
)

const Version = "0.1.0"

type authContextKey string

const (
	authUIDContextKey   authContextKey = "auth_uid"
	authEmailContextKey authContextKey = "auth_email"
)

func authUIDFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(authUIDContextKey).(string); ok {
		return v
	}
	return ""
}

func withAuthUser(ctx context.Context, uid, email string) context.Context {
	ctx = context.WithValue(ctx, authUIDContextKey, uid)
	ctx = context.WithValue(ctx, authEmailContextKey, email)
	return ctx
}

// Server holds dependencies for the HTTP API and SPA handler.
type Server struct {
	Store             *db.Store
	DataDir           string
	Mode              string
	DistFS            fs.FS
	FirebaseProjectID string
	KMSKey            []byte
	KeyVault          *saas.FirestoreKeyVault
	LibraryStore      *saas.FirestoreLibraryStore
	Shares            *ShareStore
	Singalongs        *SingalongStore
	// Uploads takes files too big for a request. Nil in local mode, which has no such limit.
	Uploads *saas.GCSUploads
	// FilesDir is durable storage for vault snapshots, originals and shares in saas mode.
	FilesDir string

	verifyToken func(ctx context.Context, token string) (uid, email string, err error)

	// persist saves this vault after a background write. Nil in local mode.
	persist func() error

	transcribeMu       sync.RWMutex
	transcribeProgress map[string]pdfomr.OMRProgress
	transcribeJobs     map[string]*transcriptionJob

	printedMu sync.Mutex
	printed   map[string]*pdfomr.PrintedMusic
}

// NewServer creates a Server with default embedded SPA assets.
func NewServer(store *db.Store, dataDir, mode string) (*Server, error) {
	if mode == "" {
		mode = "local"
	}
	distFS, err := webembed.DistFS()
	if err != nil {
		return nil, err
	}

	firebaseProjectID := strings.TrimSpace(os.Getenv("FIREBASE_PROJECT_ID"))
	if firebaseProjectID == "" {
		firebaseProjectID = "quiver-guitar"
	}
	kmsKey, _ := saas.LoadKMSKeyFromEnv()

	filesDir := strings.TrimSpace(os.Getenv("QUIVER_FILES_DIR"))
	if filesDir == "" {
		filesDir = dataDir
	}

	srv := &Server{
		Store:              store,
		FilesDir:           filesDir,
		Shares:             &ShareStore{Dir: filepath.Join(filesDir, "shares")},
		Singalongs:         &SingalongStore{Dir: filepath.Join(filesDir, "singalongs")},
		DataDir:            dataDir,
		Mode:               mode,
		DistFS:             distFS,
		FirebaseProjectID:  firebaseProjectID,
		KMSKey:             kmsKey,
		transcribeProgress: make(map[string]pdfomr.OMRProgress),
	}
	if mode == "saas" {
		srv.verifyToken = func(ctx context.Context, token string) (string, string, error) {
			return saas.VerifyFirebaseIDToken(ctx, firebaseProjectID, token)
		}
		srv.KeyVault = saas.NewFirestoreKeyVault(firebaseProjectID, kmsKey)
		srv.LibraryStore = saas.NewFirestoreLibraryStore(firebaseProjectID)
		if bucket := strings.TrimSpace(os.Getenv("GCS_MEDIA_BUCKET")); bucket != "" {
			srv.Uploads = &saas.GCSUploads{Bucket: bucket, AccessToken: srv.LibraryStore.AccessToken}
		}
		if err := checkWritable(filesDir); err != nil {
			return nil, fmt.Errorf("files directory %q is not usable: %w", filesDir, err)
		}
	}
	return srv, nil
}

// checkWritable stops startup when the bucket mount is missing. Without it every user
// would get an empty vault on scratch disk.
func checkWritable(dir string) error {
	probe, err := os.CreateTemp(dir, ".write-check-")
	if err != nil {
		return err
	}
	name := probe.Name()
	if err := probe.Close(); err != nil {
		return err
	}
	return os.Remove(name)
}

func (s *Server) requireSaaSAuth(w http.ResponseWriter, r *http.Request) (string, bool) {
	if s.Mode != "saas" {
		return "local", true
	}
	uid := authUIDFromContext(r.Context())
	if uid == "" {
		writeSignInRequired(w, "Sign in to do that.")
		return "", false
	}
	return uid, true
}

// Handler builds the http.Handler with all REST routes, CORS, logging, and SPA fallback.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/shares/{token}", s.handleGetShare)
	mux.HandleFunc("GET /api/singalongs/{code}", s.handleGetSingalong)
	mux.HandleFunc("/", s.handleSPAFallback)
	if s.Mode == "saas" {
		mux.Handle("/api/", s.saasRoutes())
	} else {
		mux.Handle("/api/", s.vaultRoutes())
	}
	return s.loggingMiddleware(s.corsMiddleware(mux))
}

func (s *Server) saasRoutes() http.Handler {
	public := s.publicRoutes()
	vaults := &tenants{base: s, open: make(map[string]*tenant)}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		token := bearerToken(r)
		if token == "" {
			public.ServeHTTP(w, r)
			return
		}
		uid, email, err := s.verifyToken(r.Context(), token)
		if err != nil {
			writeSignInRequired(w, "Your sign-in has expired. Sign in again.")
			return
		}
		vault, err := vaults.get(uid)
		if err != nil {
			log.Printf("saas: open vault: %v", err)
			writeError(w, http.StatusServiceUnavailable, "Your library could not be opened. Try again.")
			return
		}
		vault.ServeHTTP(w, r.WithContext(withAuthUser(r.Context(), uid, email)))
	})
}

func bearerToken(r *http.Request) string {
	header := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(header) < 7 || !strings.EqualFold(header[:7], "bearer ") {
		return ""
	}
	return strings.TrimSpace(header[7:])
}

// vaultRoutes is the full API over one library: the local one, or one signed-in user's.
func (s *Server) vaultRoutes() http.Handler {
	mux := http.NewServeMux()

	// Songs
	mux.HandleFunc("GET /api/songs", s.handleListSongs)
	mux.HandleFunc("POST /api/songs", s.handleCreateSong)
	mux.HandleFunc("POST /api/songs/dedupe", s.handleDedupeSongs)
	mux.HandleFunc("GET /api/songs/{id}", s.handleGetSong)
	mux.HandleFunc("PUT /api/songs/{id}", s.handleUpdateSong)
	mux.HandleFunc("PATCH /api/songs/{id}", s.handleRenameSong)
	mux.HandleFunc("DELETE /api/songs/{id}", s.handleDeleteSong)
	mux.HandleFunc("GET /api/songs/{id}/source-info", s.handleGetSongSourceInfo)
	mux.HandleFunc("GET /api/songs/{id}/source", s.handleGetSongSource)
	mux.HandleFunc("PUT /api/songs/{id}/source", s.handleAttachSongSource)
	mux.HandleFunc("DELETE /api/songs/{id}/source", s.handleRemoveSongSource)

	// Guitar Profile & App Settings
	mux.HandleFunc("GET /api/profile", s.handleGetProfile)
	mux.HandleFunc("PUT /api/profile", s.handleUpdateProfile)
	mux.HandleFunc("GET /api/settings", s.handleGetSettings)
	mux.HandleFunc("PUT /api/settings", s.handleUpdateSettings)

	// User Library Preferences (Favorites & Folders)
	mux.HandleFunc("GET /api/library/prefs", s.handleGetLibraryPrefs)
	mux.HandleFunc("PUT /api/library/prefs", s.handleUpdateLibraryPrefs)

	// Voicings
	mux.HandleFunc("GET /api/voicings", s.handleListVoicings)
	mux.HandleFunc("POST /api/voicings", s.handleCreateVoicing)

	// Annotations & Measure Patches
	mux.HandleFunc("GET /api/songs/{id}/annotations", s.handleListAnnotations)
	mux.HandleFunc("POST /api/songs/{id}/annotations", s.handleCreateAnnotation)
	mux.HandleFunc("DELETE /api/songs/{id}/annotations/{annId}", s.handleDeleteAnnotation)
	mux.HandleFunc("GET /api/songs/{id}/patches", s.handleListPatches)
	mux.HandleFunc("POST /api/songs/{id}/patches", s.handleCreatePatch)
	mux.HandleFunc("PUT /api/songs/{id}/patches/{patchId}", s.handleUpdatePatchStatus)

	// Scoped Scoring Agent
	mux.HandleFunc("POST /api/songs/{id}/agent", s.handleSongAgent)

	// Share Snapshots
	mux.HandleFunc("POST /api/shares", s.handleCreateShare)
	mux.HandleFunc("DELETE /api/shares/{token}", s.handleDeleteShare)
	mux.HandleFunc("GET /api/songs/{id}/shares", s.handleListSongShares)

	// Singalongs
	mux.HandleFunc("GET /api/singalongs", s.handleListSingalongs)
	mux.HandleFunc("POST /api/singalongs", s.handleCreateSingalong)
	mux.HandleFunc("PUT /api/singalongs/{code}", s.handleUpdateSingalong)
	mux.HandleFunc("DELETE /api/singalongs/{code}", s.handleDeleteSingalong)

	// Media
	mux.HandleFunc("POST /api/media/upload", s.handleMediaUpload)
	mux.HandleFunc("GET /api/media/{filename}", s.handleMediaServe)

	// Songbooks & PDF OMR Review Strips
	mux.HandleFunc("GET /api/songbooks", s.handleListSongbooks)
	mux.HandleFunc("POST /api/songbooks/upload", s.handleUploadSongbook)
	mux.HandleFunc("POST /api/songbooks/uploads", s.handleStartSongbookUpload)
	mux.HandleFunc("POST /api/songbooks/uploads/{id}/finish", s.handleFinishSongbookUpload)
	mux.HandleFunc("PUT /api/songbooks/{id}/toc", s.handleUpdateSongbookTOC)
	mux.HandleFunc("POST /api/songbooks/{id}/split", s.handleSplitSongbook)
	mux.HandleFunc("POST /api/songs/{id}/transcribe", s.handleTranscribeSong)
	mux.HandleFunc("DELETE /api/songs/{id}/transcribe", s.handleStopTranscription)
	mux.HandleFunc("GET /api/songs/{id}/transcribe/progress", s.handleGetTranscribeProgress)
	mux.HandleFunc("GET /api/songs/{id}/printed", s.handleGetPrintedMusic)
	mux.HandleFunc("GET /api/songs/{id}/printed/pages/{page}", s.handleGetPrintedPage)
	mux.HandleFunc("POST /api/songs/{id}/printed/bars/{bar}/read", s.handleRereadBar)
	mux.HandleFunc("GET /api/songs/{id}/transcriptions", s.handleListSongTranscriptions)
	mux.HandleFunc("GET /api/transcriptions/estimate", s.handleEstimateTranscription)
	mux.HandleFunc("GET /api/transcriptions/spend", s.handleTranscriptionSpend)
	mux.HandleFunc("GET /api/transcriptions/active", s.handleListActiveTranscriptions)
	mux.HandleFunc("GET /api/songs/{id}/strips", s.handleListSongStrips)
	mux.HandleFunc("POST /api/songs/{id}/strips/demo", s.handleDemoSongStrips)
	mux.HandleFunc("GET /api/strips/{filename}", s.handleServeStrip)

	// Practice Telemetry, SM-2 Mastery Vault & Smart Queue
	mux.HandleFunc("GET /api/songs/{id}/mastery", s.handleGetSongMastery)
	mux.HandleFunc("POST /api/songs/{id}/practice-log", s.handleLogPracticeSession)
	mux.HandleFunc("GET /api/practice/queue", s.handlePracticeQueue)

	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "endpoint not found")
	})
	return mux
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"mode":    s.Mode,
		"version": Version,
	})
}

func (s *Server) handleSPAFallback(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "endpoint not found")
		return
	}
	if s.DistFS == nil {
		http.NotFound(w, r)
		return
	}

	cleaned := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if cleaned != "" {
		if f, err := s.DistFS.Open(cleaned); err == nil {
			defer f.Close()
			if stat, err := f.Stat(); err == nil && !stat.IsDir() {
				http.FileServer(http.FS(s.DistFS)).ServeHTTP(w, r)
				return
			}
		}
	}

	// SPA fallback: serve index.html
	idx, err := s.DistFS.Open("index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer idx.Close()

	data, err := io.ReadAll(idx)
	if err != nil {
		http.Error(w, "failed to read index.html", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Range")
		w.Header().Set("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (s *Server) loggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		log.Printf("%s %s %d %s", r.Method, r.URL.RequestURI(), rec.status, time.Since(start).Round(time.Millisecond))
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
