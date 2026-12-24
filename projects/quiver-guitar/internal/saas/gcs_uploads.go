package saas

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const defaultGCSBaseURL = "https://storage.googleapis.com"

// GCSUploads lets a browser send one file straight to the bucket. Cloud Run refuses
// request bodies over 32 MB, so large songbooks can't go through the API.
type GCSUploads struct {
	Bucket      string
	BaseURL     string
	HTTPClient  *http.Client
	AccessToken func(ctx context.Context) (string, error)
}

// Start opens an upload session for a single object of exactly size bytes. Whoever holds
// the returned URL can write that object and nothing else. Only origin can use it from a page.
func (u *GCSUploads) Start(ctx context.Context, object, contentType, origin string, size int64) (string, error) {
	token, err := u.AccessToken(ctx)
	if err != nil {
		return "", err
	}
	base := strings.TrimRight(u.BaseURL, "/")
	if base == "" {
		base = defaultGCSBaseURL
	}
	endpoint := fmt.Sprintf("%s/upload/storage/v1/b/%s/o?uploadType=resumable&name=%s",
		base, url.PathEscape(u.Bucket), url.QueryEscape(object))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Upload-Content-Type", contentType)
	req.Header.Set("X-Upload-Content-Length", strconv.FormatInt(size, 10))
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	client := u.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		return "", fmt.Errorf("start upload: storage status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	session := resp.Header.Get("Location")
	if session == "" {
		return "", errors.New("start upload: storage returned no session")
	}
	return session, nil
}
