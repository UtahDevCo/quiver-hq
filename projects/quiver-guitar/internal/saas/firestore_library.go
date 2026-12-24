package saas

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// FirestoreLibraryStore persists per-user favorites and folders at
// users/{uid}/library_prefs/default.
type FirestoreLibraryStore struct {
	ProjectID        string
	HTTPClient       *http.Client
	BaseURL          string
	MetadataTokenURL string

	tokenMu     sync.Mutex
	accessToken string
	tokenExpiry time.Time
}

// NewFirestoreLibraryStore creates a new FirestoreLibraryStore for the given GCP/Firebase project.
func NewFirestoreLibraryStore(projectID string) *FirestoreLibraryStore {
	return &FirestoreLibraryStore{
		ProjectID:        strings.TrimSpace(projectID),
		HTTPClient:       &http.Client{Timeout: 15 * time.Second},
		BaseURL:          defaultFirestoreBaseURL,
		MetadataTokenURL: defaultMetadataTokenURL,
	}
}

func (s *FirestoreLibraryStore) baseURL() string {
	base := strings.TrimRight(s.BaseURL, "/")
	if base == "" {
		return defaultFirestoreBaseURL
	}
	return base
}

func (s *FirestoreLibraryStore) httpClient() *http.Client {
	if s.HTTPClient != nil {
		return s.HTTPClient
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (s *FirestoreLibraryStore) libraryPrefsDocURL(uid string) string {
	return fmt.Sprintf(
		"%s/projects/%s/databases/(default)/documents/users/%s/library_prefs/default",
		s.baseURL(),
		url.PathEscape(s.ProjectID),
		url.PathEscape(uid),
	)
}

// AccessToken returns the service account's token, cached until it nears expiry.
func (s *FirestoreLibraryStore) AccessToken(ctx context.Context) (string, error) {
	return s.getAccessToken(ctx)
}

func (s *FirestoreLibraryStore) getAccessToken(ctx context.Context) (string, error) {
	if override := strings.TrimSpace(os.Getenv("GOOGLE_OAUTH_ACCESS_TOKEN")); override != "" {
		return override, nil
	}

	s.tokenMu.Lock()
	if s.accessToken != "" && time.Now().Before(s.tokenExpiry.Add(-60*time.Second)) {
		tok := s.accessToken
		s.tokenMu.Unlock()
		return tok, nil
	}
	s.tokenMu.Unlock()

	metaURL := s.MetadataTokenURL
	if metaURL == "" {
		metaURL = defaultMetadataTokenURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, metaURL, nil)
	if err != nil {
		return "", fmt.Errorf("build metadata token request: %w", err)
	}
	req.Header.Set("Metadata-Flavor", "Google")

	resp, err := s.httpClient().Do(req)
	if err != nil {
		return "", fmt.Errorf("fetch gcp metadata token: %w", err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", fmt.Errorf("read metadata token response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("gcp metadata token status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var tokResp struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.Unmarshal(raw, &tokResp); err != nil {
		return "", fmt.Errorf("decode metadata token: %w", err)
	}
	if strings.TrimSpace(tokResp.AccessToken) == "" {
		return "", errors.New("empty access_token from gcp metadata server")
	}

	ttl := time.Duration(tokResp.ExpiresIn) * time.Second
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}

	s.tokenMu.Lock()
	s.accessToken = tokResp.AccessToken
	s.tokenExpiry = time.Now().Add(ttl)
	s.tokenMu.Unlock()

	return tokResp.AccessToken, nil
}

// GetLibraryPrefs reads per-user favorites and folders from users/{uid}/library_prefs/default.
// Returns an empty UserLibraryPrefs struct if the document does not exist yet.
func (s *FirestoreLibraryStore) GetLibraryPrefs(ctx context.Context, uid string) (*model.UserLibraryPrefs, error) {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return nil, errors.New("uid is required")
	}

	token, err := s.getAccessToken(ctx)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.libraryPrefsDocURL(uid), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := s.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("firestore get library_prefs: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return &model.UserLibraryPrefs{
			FavoriteSongIDs: []string{},
			Folders:         []model.SongFolder{},
		}, nil
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("read firestore library_prefs response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("firestore get library_prefs status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var doc firestoreDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("decode firestore library_prefs document: %w", err)
	}

	payload := strings.TrimSpace(doc.Fields["payloadJson"].StringValue)
	if payload == "" {
		return &model.UserLibraryPrefs{
			FavoriteSongIDs: []string{},
			Folders:         []model.SongFolder{},
		}, nil
	}

	var prefs model.UserLibraryPrefs
	if err := json.Unmarshal([]byte(payload), &prefs); err != nil {
		return nil, fmt.Errorf("decode library_prefs json: %w", err)
	}
	if prefs.FavoriteSongIDs == nil {
		prefs.FavoriteSongIDs = []string{}
	}
	if prefs.Folders == nil {
		prefs.Folders = []model.SongFolder{}
	}
	for i := range prefs.Folders {
		if prefs.Folders[i].SongIDs == nil {
			prefs.Folders[i].SongIDs = []string{}
		}
	}
	return &prefs, nil
}

// SaveLibraryPrefs writes per-user favorites and folders to users/{uid}/library_prefs/default.
func (s *FirestoreLibraryStore) SaveLibraryPrefs(ctx context.Context, uid string, prefs *model.UserLibraryPrefs) error {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return errors.New("uid is required")
	}
	if prefs == nil {
		prefs = &model.UserLibraryPrefs{}
	}
	if prefs.FavoriteSongIDs == nil {
		prefs.FavoriteSongIDs = []string{}
	}
	if prefs.Folders == nil {
		prefs.Folders = []model.SongFolder{}
	}
	updatedAt := strings.TrimSpace(prefs.UpdatedAt)
	if updatedAt == "" {
		updatedAt = time.Now().UTC().Format(time.RFC3339)
		prefs.UpdatedAt = updatedAt
	}

	payloadBytes, err := json.Marshal(prefs)
	if err != nil {
		return fmt.Errorf("marshal library_prefs: %w", err)
	}

	token, err := s.getAccessToken(ctx)
	if err != nil {
		return err
	}

	doc := firestoreDocument{
		Fields: map[string]firestoreValue{
			"payloadJson": {StringValue: string(payloadBytes)},
			"updatedAt":   {StringValue: updatedAt},
		},
	}
	bodyBytes, err := json.Marshal(doc)
	if err != nil {
		return err
	}

	patchURL := s.libraryPrefsDocURL(uid) + "?updateMask.fieldPaths=payloadJson&updateMask.fieldPaths=updatedAt"
	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, patchURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient().Do(req)
	if err != nil {
		return fmt.Errorf("firestore save library_prefs: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		return fmt.Errorf("firestore save library_prefs status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	return nil
}
