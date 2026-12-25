package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/db"
)

const (
	maxTranscriptionNote = 500
	transcriptionLimit   = 30 * time.Minute
	stopPatience         = 10 * time.Second
)

var errStoppedByPlayer = errors.New("stopped by the player")

type transcriptionJob struct {
	stop context.CancelCauseFunc
	done chan struct{}
}

// beginTranscription returns a context that outlives the request, so leaving the page doesn't
// end the run. Call finish when it's over.
func (s *Server) beginTranscription(songID string) (context.Context, func()) {
	limited, cancel := context.WithTimeout(context.Background(), transcriptionLimit)
	ctx, stop := context.WithCancelCause(limited)
	job := &transcriptionJob{stop: stop, done: make(chan struct{})}
	s.transcribeMu.Lock()
	if s.transcribeJobs == nil {
		s.transcribeJobs = make(map[string]*transcriptionJob)
	}
	s.transcribeJobs[songID] = job
	s.transcribeMu.Unlock()
	return ctx, func() {
		s.transcribeMu.Lock()
		if s.transcribeJobs[songID] == job {
			delete(s.transcribeJobs, songID)
		}
		s.transcribeMu.Unlock()
		stop(nil)
		cancel()
		close(job.done)
	}
}

// handleStopTranscription answers once the run has ended, so it can be started again straight away.
func (s *Server) handleStopTranscription(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	s.transcribeMu.RLock()
	job := s.transcribeJobs[r.PathValue("id")]
	s.transcribeMu.RUnlock()
	if job != nil {
		job.stop(errStoppedByPlayer)
		select {
		case <-job.done:
		case <-time.After(stopPatience):
			writeError(w, http.StatusConflict, "It’s still stopping. Try again in a moment.")
			return
		case <-r.Context().Done():
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// songLines keeps the lines read for one song.
type songLines struct {
	store  *db.Store
	songID string
}

func (l songLines) LoadLine(ctx context.Context, key string) ([]byte, bool) {
	payload, err := l.store.TranscribedLine(ctx, l.songID, key)
	return []byte(payload), err == nil
}

func (l songLines) SaveLine(ctx context.Context, key string, payload []byte) error {
	return l.store.SaveTranscribedLine(ctx, l.songID, key, string(payload))
}
