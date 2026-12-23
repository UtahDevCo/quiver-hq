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
)

const (
	defaultFirestoreBaseURL = "https://firestore.googleapis.com/v1"
	defaultMetadataTokenURL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token"
)

// UserKeyBundle represents a user's BYOK API keys and model preferences.
// It is always serialized to JSON and AES-256-GCM encrypted before being persisted to Firestore.
type UserKeyBundle struct {
	GeminiAPIKey   string `json:"geminiApiKey,omitempty"`
	ClaudeAPIKey   string `json:"claudeApiKey,omitempty"`
	OpenAIAPIKey   string `json:"openaiApiKey,omitempty"`
	ActiveProvider string `json:"activeProvider,omitempty"`
	GeminiModel    string `json:"geminiModel,omitempty"`
	ClaudeModel    string `json:"claudeModel,omitempty"`
	OpenAIModel    string `json:"openaiModel,omitempty"`
}

// FirestoreKeyVault stores encrypted per-user API key bundles in Cloud Firestore
// at projects/{projectID}/databases/(default)/documents/users/{uid}/secrets/api_keys.
type FirestoreKeyVault struct {
	ProjectID        string
	KMSKey           []byte
	HTTPClient       *http.Client
	BaseURL          string
	MetadataTokenURL string

	tokenMu     sync.Mutex
	accessToken string
	tokenExpiry time.Time
}

// NewFirestoreKeyVault creates a new FirestoreKeyVault for the given GCP/Firebase project and 32-byte KMS key.
func NewFirestoreKeyVault(projectID string, kmsKey []byte) *FirestoreKeyVault {
	return &FirestoreKeyVault{
		ProjectID:        strings.TrimSpace(projectID),
		KMSKey:           kmsKey,
		HTTPClient:       &http.Client{Timeout: 15 * time.Second},
		BaseURL:          defaultFirestoreBaseURL,
		MetadataTokenURL: defaultMetadataTokenURL,
	}
}

func (v *FirestoreKeyVault) documentURL(uid string) string {
	base := strings.TrimRight(v.BaseURL, "/")
	if base == "" {
		base = defaultFirestoreBaseURL
	}
	return fmt.Sprintf(
		"%s/projects/%s/databases/(default)/documents/users/%s/secrets/api_keys",
		base,
		url.PathEscape(v.ProjectID),
		url.PathEscape(uid),
	)
}

func (v *FirestoreKeyVault) httpClient() *http.Client {
	if v.HTTPClient != nil {
		return v.HTTPClient
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (v *FirestoreKeyVault) getAccessToken(ctx context.Context) (string, error) {
	if override := strings.TrimSpace(os.Getenv("GOOGLE_OAUTH_ACCESS_TOKEN")); override != "" {
		return override, nil
	}

	v.tokenMu.Lock()
	if v.accessToken != "" && time.Now().Before(v.tokenExpiry.Add(-60*time.Second)) {
		tok := v.accessToken
		v.tokenMu.Unlock()
		return tok, nil
	}
	v.tokenMu.Unlock()

	metaURL := v.MetadataTokenURL
	if metaURL == "" {
		metaURL = defaultMetadataTokenURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, metaURL, nil)
	if err != nil {
		return "", fmt.Errorf("build metadata token request: %w", err)
	}
	req.Header.Set("Metadata-Flavor", "Google")

	resp, err := v.httpClient().Do(req)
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

	v.tokenMu.Lock()
	v.accessToken = tokResp.AccessToken
	v.tokenExpiry = time.Now().Add(ttl)
	v.tokenMu.Unlock()

	return tokResp.AccessToken, nil
}

type firestoreDocument struct {
	Fields map[string]firestoreValue `json:"fields"`
}

type firestoreValue struct {
	StringValue string `json:"stringValue,omitempty"`
}

// GetUserKeys fetches and decrypts the user's API key bundle from Firestore.
// If the document does not exist yet (404), it returns an empty bundle and nil error.
func (v *FirestoreKeyVault) GetUserKeys(ctx context.Context, uid string) (*UserKeyBundle, error) {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return nil, errors.New("uid is required")
	}
	if len(v.KMSKey) != 32 {
		return nil, errors.New("QUIVER_KMS_KEY is not configured")
	}

	token, err := v.getAccessToken(ctx)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.documentURL(uid), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := v.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("firestore get api_keys: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return &UserKeyBundle{}, nil
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("read firestore response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("firestore get status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var doc firestoreDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("decode firestore document: %w", err)
	}

	encrypted := strings.TrimSpace(doc.Fields["encryptedPayload"].StringValue)
	if encrypted == "" {
		return &UserKeyBundle{}, nil
	}

	plaintext, err := DecryptString(v.KMSKey, encrypted)
	if err != nil {
		return nil, fmt.Errorf("decrypt user api keys: %w", err)
	}

	var bundle UserKeyBundle
	if err := json.Unmarshal([]byte(plaintext), &bundle); err != nil {
		return nil, fmt.Errorf("decode user api keys json: %w", err)
	}
	return &bundle, nil
}

// SaveUserKeys encrypts the user's API key bundle with AES-256-GCM and writes it to Firestore.
// Plaintext API keys are never transmitted to or stored in Firestore.
func (v *FirestoreKeyVault) SaveUserKeys(ctx context.Context, uid string, bundle *UserKeyBundle) error {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return errors.New("uid is required")
	}
	if len(v.KMSKey) != 32 {
		return errors.New("QUIVER_KMS_KEY is not configured")
	}
	if bundle == nil {
		bundle = &UserKeyBundle{}
	}

	plainBytes, err := json.Marshal(bundle)
	if err != nil {
		return fmt.Errorf("marshal user key bundle: %w", err)
	}
	encrypted, err := EncryptString(v.KMSKey, string(plainBytes))
	if err != nil {
		return fmt.Errorf("encrypt user key bundle: %w", err)
	}

	token, err := v.getAccessToken(ctx)
	if err != nil {
		return err
	}

	doc := firestoreDocument{
		Fields: map[string]firestoreValue{
			"encryptedPayload": {StringValue: encrypted},
			"updatedAt":        {StringValue: time.Now().UTC().Format(time.RFC3339)},
		},
	}
	bodyBytes, err := json.Marshal(doc)
	if err != nil {
		return err
	}

	patchURL := v.documentURL(uid) + "?updateMask.fieldPaths=encryptedPayload&updateMask.fieldPaths=updatedAt"
	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, patchURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	resp, err := v.httpClient().Do(req)
	if err != nil {
		return fmt.Errorf("firestore patch api_keys: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		return fmt.Errorf("firestore patch status %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	return nil
}
