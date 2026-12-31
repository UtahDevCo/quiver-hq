package pdfomr

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// Gemini's flex tier costs half as much. Most lines come back from it in half a minute, and one that
// doesn't is asked for again at the usual price.
const (
	flexPatience = 75 * time.Second
	flexMisses   = 6 // after this many it is too busy to be worth the wait
)

type visionCall func(ctx context.Context, how effort) (*geminiOMRPayload, geminiBatchUsage, error)

type flexTier struct {
	offered bool
	asked   atomic.Int32
	missed  atomic.Int32
}

func newFlexTier(provider, modelName string) *flexTier {
	// Hydrogen requests sit in the flex queue until they time out.
	return &flexTier{offered: provider == "gemini" && strings.Contains(modelName, "helium")}
}

// ask tries the cheap tier first. patience is how long the usual tier gets.
func (f *flexTier) ask(ctx context.Context, thinking string, patience time.Duration, call visionCall) (*geminiOMRPayload, geminiBatchUsage, error) {
	try := func(patience time.Duration, flex bool) (*geminiOMRPayload, geminiBatchUsage, error) {
		ctx, cancel := context.WithTimeout(ctx, patience)
		defer cancel()
		return call(ctx, effort{thinking: thinking, flex: flex})
	}
	if f.offered && f.missed.Load() < flexMisses {
		f.asked.Add(1)
		payload, used, err := try(flexPatience, true)
		if !flexTooBusy(err) || ctx.Err() != nil {
			return payload, used, err
		}
		f.missed.Add(1)
	}
	return try(patience, false)
}

func flexTooBusy(err error) bool {
	var refused *apiError
	if errors.As(err, &refused) {
		return refused.status >= 500 || refused.status == http.StatusTooManyRequests && !IsDailyLimit(err) && !IsModelNotIncluded(err) && !IsSpendingCap(err)
	}
	return errors.Is(err, context.DeadlineExceeded)
}
