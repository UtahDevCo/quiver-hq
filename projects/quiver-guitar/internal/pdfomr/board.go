package pdfomr

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"os"
	"strings"
	"sync"
	"time"
)

// What each line of music is doing, as the letters of OMRProgress.Lines.
const (
	lineQueued  = '.'
	lineReading = 'r'
	linePaused  = 'w' // the provider was busy, so it will be asked again
	lineRead    = 'd'
	lineUnread  = 'x'
)

// LineStore remembers lines that were read, so a run that stops can carry on. It may be nil.
type LineStore interface {
	LoadLine(ctx context.Context, key string) (payload []byte, found bool)
	SaveLine(ctx context.Context, key string, payload []byte) error
}

// lineKey leaves the model out, so a run can be finished with a different one.
func lineKey(pngPath, note string) (string, error) {
	image, err := os.ReadFile(pngPath)
	if err != nil {
		return "", err
	}
	sum := sha256.New()
	sum.Write(image)
	sum.Write([]byte("\x00" + strings.TrimSpace(note)))
	return hex.EncodeToString(sum.Sum(nil)), nil
}

func loadLine(ctx context.Context, store LineStore, key string) *geminiOMRPayload {
	if store == nil || key == "" {
		return nil
	}
	raw, found := store.LoadLine(ctx, key)
	if !found {
		return nil
	}
	var payload geminiOMRPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil
	}
	return &payload
}

func saveLine(ctx context.Context, store LineStore, key string, payload *geminiOMRPayload) {
	if store == nil || key == "" || payload == nil {
		return
	}
	raw, err := json.Marshal(payload)
	if err == nil {
		err = store.SaveLine(context.WithoutCancel(ctx), key, raw)
	}
	if err != nil {
		log.Printf("transcription: a line was read but not kept: %v", err)
	}
}

// board tracks every line of a run and reports each change.
type board struct {
	mu      sync.Mutex
	lines   []byte
	usage   geminiBatchUsage
	retryAt time.Time
	report  func(lines string, usage geminiBatchUsage, retryAt time.Time)
}

func newBoard(n int, report func(string, geminiBatchUsage, time.Time)) *board {
	return &board{lines: []byte(strings.Repeat(string(lineQueued), n)), report: report}
}

func (b *board) set(i int, state byte, used geminiBatchUsage, retryAt time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.lines[i] = state
	b.usage.add(used)
	if !retryAt.IsZero() {
		b.retryAt = retryAt
	}
	// Reported under the lock, so an older state never lands on top of a newer one.
	b.report(string(b.lines), b.usage, b.retryAt)
}

// charge adds what was spent on something other than a whole line.
func (b *board) charge(used geminiBatchUsage) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.usage.add(used)
}

func (b *board) spent() geminiBatchUsage {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.usage
}
