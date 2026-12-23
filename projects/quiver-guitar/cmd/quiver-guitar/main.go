package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/api"
	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "import-voicings" {
		if err := runImportVoicings(os.Args[2:]); err != nil {
			log.Fatalf("import-voicings failed: %v", err)
		}
		return
	}

	defaultPort := 8080
	if envPort := strings.TrimSpace(os.Getenv("PORT")); envPort != "" {
		if p, err := strconv.Atoi(envPort); err == nil && p > 0 {
			defaultPort = p
		}
	}

	mode := flag.String("mode", "local", "server mode: local or saas")
	port := flag.Int("port", defaultPort, "HTTP listen port")
	dataDir := flag.String("data-dir", "./data", "directory for SQLite vault and media files")
	flag.Parse()

	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		log.Fatalf("failed to create data-dir %q: %v", *dataDir, err)
	}

	dbPath := filepath.Join(*dataDir, "quiver-guitar.db")
	openStore := db.Open
	if *mode == "saas" {
		openStore = db.OpenShared
	}
	store, err := openStore(dbPath)
	if err != nil {
		log.Fatalf("failed to open vault database %q: %v", dbPath, err)
	}
	defer store.Close()

	srv, err := api.NewServer(store, *dataDir, *mode)
	if err != nil {
		log.Fatalf("failed to initialize API server: %v", err)
	}

	addr := fmt.Sprintf(":%d", *port)
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("Quiver Guitar v%s listening on http://localhost%s (mode=%s, data=%s)", api.Version, addr, *mode, *dataDir)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}

type voicingPack struct {
	Source   string          `json:"source"`
	Voicings []model.Voicing `json:"voicings"`
}

func runImportVoicings(args []string) error {
	fs := flag.NewFlagSet("import-voicings", flag.ExitOnError)
	dataDir := fs.String("data-dir", "./data", "directory for SQLite vault")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() < 1 {
		return fmt.Errorf("usage: quiver-guitar import-voicings [--data-dir ./data] <file.json>")
	}
	filePath := fs.Arg(0)

	raw, err := os.ReadFile(filePath)
	if err != nil {
		return fmt.Errorf("read %q: %w", filePath, err)
	}

	voicings, defaultSource, err := decodeVoicingPack(raw)
	if err != nil {
		return err
	}

	dbPath := filepath.Join(*dataDir, "quiver-guitar.db")
	store, err := db.Open(dbPath)
	if err != nil {
		return fmt.Errorf("open db: %w", err)
	}
	defer store.Close()

	ctx := context.Background()
	passed, failed := 0, 0
	for i := range voicings {
		v := voicings[i]
		if v.Source == "" && defaultSource != "" {
			v.Source = defaultSource
		}
		if err := model.ValidateVoicing(&v); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "FAIL [%d] chord=%q: %v\n", i, v.Chord, err)
			continue
		}
		if _, err := store.SaveVoicing(ctx, &v); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "FAIL [%d] chord=%q (db): %v\n", i, v.Chord, err)
			continue
		}
		passed++
	}

	fmt.Printf("Imported voicings from %s: %d passed, %d failed (total %d)\n", filePath, passed, failed, len(voicings))
	if failed > 0 {
		return fmt.Errorf("%d voicings failed checksum validation", failed)
	}
	return nil
}

func decodeVoicingPack(raw []byte) ([]model.Voicing, string, error) {
	var arr []model.Voicing
	if err := json.Unmarshal(raw, &arr); err == nil {
		return arr, "", nil
	}
	var pack voicingPack
	if err := json.Unmarshal(raw, &pack); err != nil {
		return nil, "", fmt.Errorf("decode voicing pack JSON: %w", err)
	}
	return pack.Voicings, pack.Source, nil
}
