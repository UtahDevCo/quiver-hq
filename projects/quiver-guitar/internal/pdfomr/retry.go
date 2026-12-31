package pdfomr

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type apiError struct {
	provider string
	status   int
	body     string
}

func (e *apiError) Error() string {
	snippet := strings.TrimSpace(e.body)
	if len(snippet) > 300 {
		snippet = snippet[:300] + "..."
	}
	return fmt.Sprintf("%s api status %d: %s", e.provider, e.status, snippet)
}

var (
	dailyQuota    = regexp.MustCompile(`(?i)per[_ ]?day`)
	noQuota       = regexp.MustCompile(`(?i)\blimit: 0\b`)
	freeAllowance = regexp.MustCompile(`(?i)limit: (\d+) requests per day on Free Tier`)
	retryAfter    = regexp.MustCompile(`(?i)(?:"retryDelay":\s*"|retry in )(\d+(?:\.\d+)?)s`)
)

// IsDailyLimit reports whether a key has used up its requests for the day.
func IsDailyLimit(err error) bool {
	var e *apiError
	return errors.As(err, &e) && e.status == http.StatusTooManyRequests && dailyQuota.MatchString(e.body) && !noQuota.MatchString(e.body)
}

// IsModelNotIncluded reports whether a key's plan gives it no use of the model at all.
func IsModelNotIncluded(err error) bool {
	var e *apiError
	return errors.As(err, &e) && e.status == http.StatusTooManyRequests && noQuota.MatchString(e.body)
}

// IsSpendingCap reports whether Google is holding requests back to stay under the project's own monthly cap.
func IsSpendingCap(err error) bool {
	var e *apiError
	return errors.As(err, &e) && e.status == http.StatusTooManyRequests && strings.Contains(e.body, "spending cap")
}

// FreeDailyAllowance is how many requests a day a free key gets, when the refusal says.
func FreeDailyAllowance(err error) (int, bool) {
	var e *apiError
	if !errors.As(err, &e) {
		return 0, false
	}
	m := freeAllowance.FindStringSubmatch(e.body)
	if m == nil {
		return 0, false
	}
	n, convErr := strconv.Atoi(m[1])
	return n, convErr == nil && n > 0
}

// refusesEverything reports whether the next strip would be turned away too.
func refusesEverything(err error) bool {
	var e *apiError
	return errors.As(err, &e) && e.status >= 400 && e.status < 500
}

var retryWait = 2 * time.Second

// askUntilRead repeats a request the provider was too busy for. Any other failure gets one more
// try, because a garbled answer rarely comes twice.
func askUntilRead(ctx context.Context, line *queue, onWait func(until time.Time), ask func() (*geminiOMRPayload, geminiBatchUsage, error)) (*geminiOMRPayload, geminiBatchUsage, error) {
	var spent geminiBatchUsage
	wait := retryWait
	for try := 1; ; try++ {
		if err := line.enter(ctx); err != nil {
			return nil, spent, err
		}
		payload, usage, err := ask()
		line.leave()
		spent.add(usage)
		if err == nil || ctx.Err() != nil {
			return payload, spent, err
		}

		var refused *apiError
		tries := 2
		if errors.As(err, &refused) {
			switch {
			case refused.status == http.StatusTooManyRequests && !IsDailyLimit(err) && !IsModelNotIncluded(err):
				tries = 6
				pause := wait
				if m := retryAfter.FindStringSubmatch(refused.body); m != nil {
					seconds, _ := strconv.ParseFloat(m[1], 64)
					pause = max(pause, min(time.Duration(seconds*float64(time.Second)), 90*time.Second))
				}
				line.slowDown(pause)
			case refused.status >= 500:
				tries = 5
			default:
				tries = 1
			}
		}
		if try >= tries {
			return nil, spent, err
		}
		onWait(time.Now().Add(wait))
		select {
		case <-ctx.Done():
			return nil, spent, ctx.Err()
		case <-time.After(wait):
		}
		wait = min(wait*3, 27*retryWait)
	}
}

// queue limits how many requests run at once. Free keys allow few a minute, and refused
// requests can count against them, so a refusal holds everyone back.
type queue struct {
	mu       sync.Mutex
	limit    int
	running  int
	resumeAt time.Time
}

func newQueue(limit int) *queue { return &queue{limit: limit} }

func (q *queue) enter(ctx context.Context) error {
	for {
		q.mu.Lock()
		if q.running < q.limit && !time.Now().Before(q.resumeAt) {
			q.running++
			q.mu.Unlock()
			return nil
		}
		q.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func (q *queue) leave() {
	q.mu.Lock()
	q.running--
	q.mu.Unlock()
}

func (q *queue) slowDown(pause time.Duration) {
	q.mu.Lock()
	defer q.mu.Unlock()
	now := time.Now()
	// Refusals that arrive during a pause belong to the burst that caused it.
	if now.After(q.resumeAt) {
		q.limit = max(1, q.limit/2)
	}
	if until := now.Add(pause); until.After(q.resumeAt) {
		q.resumeAt = until
	}
}
