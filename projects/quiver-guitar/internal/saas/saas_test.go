package saas

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestAES256GCMRoundTripAndTamperDetection(t *testing.T) {
	key, err := ParseKMSKey("my-super-secret-passphrase-for-kms")
	if err != nil {
		t.Fatalf("ParseKMSKey: %v", err)
	}
	if len(key) != 32 {
		t.Fatalf("expected 32-byte key, got %d", len(key))
	}

	plaintext := `{"geminiApiKey":"AIzaSyTest123","claudeApiKey":"sk-ant-test","openaiApiKey":"sk-openai-test"}`
	ct1, err := EncryptString(key, plaintext)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	ct2, err := EncryptString(key, plaintext)
	if err != nil {
		t.Fatalf("EncryptString (second): %v", err)
	}
	if ct1 == ct2 {
		t.Fatalf("expected unique nonces so ciphertexts differ")
	}
	if strings.Contains(ct1, "AIzaSyTest123") {
		t.Fatalf("ciphertext leaked plaintext")
	}

	got, err := DecryptString(key, ct1)
	if err != nil {
		t.Fatalf("DecryptString: %v", err)
	}
	if got != plaintext {
		t.Fatalf("round-trip mismatch: got %q, want %q", got, plaintext)
	}

	// Tamper detection: flip one byte in the decoded ciphertext.
	raw, err := base64.StdEncoding.DecodeString(ct1)
	if err != nil {
		t.Fatalf("base64 decode: %v", err)
	}
	raw[len(raw)-1] ^= 0xFF
	tampered := base64.StdEncoding.EncodeToString(raw)
	if _, err := DecryptString(key, tampered); err == nil {
		t.Fatalf("expected DecryptString to fail on tampered ciphertext")
	}

	// Wrong key detection.
	wrongKey, _ := ParseKMSKey("different-passphrase")
	if _, err := DecryptString(wrongKey, ct1); err == nil {
		t.Fatalf("expected DecryptString to fail with wrong key")
	}

	// Truncated ciphertext detection.
	if _, err := DecryptString(key, base64.StdEncoding.EncodeToString([]byte("short"))); err == nil {
		t.Fatalf("expected DecryptString to fail on short ciphertext")
	}
}

func TestParseKMSKeyFormats(t *testing.T) {
	raw32 := make([]byte, 32)
	for i := range raw32 {
		raw32[i] = byte(i + 1)
	}

	b64Key, err := ParseKMSKey(base64.StdEncoding.EncodeToString(raw32))
	if err != nil || string(b64Key) != string(raw32) {
		t.Fatalf("base64 32-byte key mismatch: err=%v len=%d", err, len(b64Key))
	}

	hexKey, err := ParseKMSKey(hex.EncodeToString(raw32))
	if err != nil || string(hexKey) != string(raw32) {
		t.Fatalf("hex 32-byte key mismatch: err=%v len=%d", err, len(hexKey))
	}

	emptyKey, err := ParseKMSKey("   ")
	if err != nil || emptyKey != nil {
		t.Fatalf("expected nil key for empty input, got len=%d err=%v", len(emptyKey), err)
	}
}

func TestVerifyFirebaseIDToken(t *testing.T) {
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "firebase-test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
	}
	derBytes, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &privKey.PublicKey, privKey)
	if err != nil {
		t.Fatalf("create cert: %v", err)
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: derBytes})

	certsServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"test-kid-1": string(certPEM),
		})
	}))
	defer certsServer.Close()

	origURL := firebaseCertsURL
	firebaseCertsURL = certsServer.URL
	resetFirebaseCertCacheForTest()
	defer func() {
		firebaseCertsURL = origURL
		resetFirebaseCertCacheForTest()
	}()

	signJWT := func(claims map[string]any) string {
		hdrJSON, _ := json.Marshal(map[string]string{"alg": "RS256", "kid": "test-kid-1"})
		payJSON, _ := json.Marshal(claims)
		signingInput := base64.RawURLEncoding.EncodeToString(hdrJSON) + "." + base64.RawURLEncoding.EncodeToString(payJSON)
		digest := sha256.Sum256([]byte(signingInput))
		sig, err := rsa.SignPKCS1v15(rand.Reader, privKey, crypto.SHA256, digest[:])
		if err != nil {
			t.Fatalf("sign jwt: %v", err)
		}
		return signingInput + "." + base64.RawURLEncoding.EncodeToString(sig)
	}

	now := time.Now().Unix()
	validToken := signJWT(map[string]any{
		"aud":   "quiver-guitar",
		"iss":   "https://securetoken.google.com/quiver-guitar",
		"sub":   "user-uid-42",
		"email": "guitarist@example.com",
		"iat":   now - 10,
		"exp":   now + 3600,
	})

	uid, email, err := VerifyFirebaseIDToken(context.Background(), "quiver-guitar", validToken)
	if err != nil {
		t.Fatalf("VerifyFirebaseIDToken valid: %v", err)
	}
	if uid != "user-uid-42" || email != "guitarist@example.com" {
		t.Fatalf("unexpected identity: uid=%q email=%q", uid, email)
	}

	// Expired token must fail.
	expiredToken := signJWT(map[string]any{
		"aud": "quiver-guitar",
		"iss": "https://securetoken.google.com/quiver-guitar",
		"sub": "user-uid-42",
		"iat": now - 7200,
		"exp": now - 60,
	})
	if _, _, err := VerifyFirebaseIDToken(context.Background(), "quiver-guitar", expiredToken); err == nil {
		t.Fatalf("expected expired token to fail")
	}

	// Wrong audience must fail.
	wrongAudToken := signJWT(map[string]any{
		"aud": "other-project",
		"iss": "https://securetoken.google.com/quiver-guitar",
		"sub": "user-uid-42",
		"iat": now - 10,
		"exp": now + 3600,
	})
	if _, _, err := VerifyFirebaseIDToken(context.Background(), "quiver-guitar", wrongAudToken); err == nil {
		t.Fatalf("expected wrong aud token to fail")
	}

	// Tampered signature must fail.
	tampered := validToken[:len(validToken)-2] + "AA"
	if _, _, err := VerifyFirebaseIDToken(context.Background(), "quiver-guitar", tampered); err == nil {
		t.Fatalf("expected tampered signature to fail")
	}
}

func TestFirestoreKeyVaultEncryptedRoundTrip(t *testing.T) {
	t.Setenv("GOOGLE_OAUTH_ACCESS_TOKEN", "test-oauth-token")

	var storedBody []byte
	mockFS := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-oauth-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/projects/quiver-guitar/databases/(default)/documents/users/uid-123/secrets/api_keys") {
			http.Error(w, "wrong path: "+r.URL.Path, http.StatusNotFound)
			return
		}
		switch r.Method {
		case http.MethodPatch:
			raw, _ := io.ReadAll(r.Body)
			if strings.Contains(string(raw), "sk-ant-secret-key") || strings.Contains(string(raw), "sk-openai-secret") {
				t.Errorf("firestore payload contained plaintext API key: %s", string(raw))
			}
			storedBody = raw
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(storedBody)
		case http.MethodGet:
			if len(storedBody) == 0 {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(storedBody)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	}))
	defer mockFS.Close()

	kmsKey, _ := ParseKMSKey("firestore-vault-test-key")
	vault := NewFirestoreKeyVault("quiver-guitar", kmsKey)
	vault.BaseURL = mockFS.URL

	// Initially 404 -> empty bundle without error.
	empty, err := vault.GetUserKeys(context.Background(), "uid-123")
	if err != nil {
		t.Fatalf("GetUserKeys (empty): %v", err)
	}
	if empty.ClaudeAPIKey != "" || empty.OpenAIAPIKey != "" {
		t.Fatalf("expected empty bundle, got %+v", empty)
	}

	want := &UserKeyBundle{
		GeminiAPIKey:   "AIza-test",
		ClaudeAPIKey:   "sk-ant-secret-key",
		OpenAIAPIKey:   "sk-openai-secret",
		ActiveProvider: "claude",
		GeminiModel:    "gemini-4-hydrogen",
		ClaudeModel:    "claude-sonnet-4-6",
		OpenAIModel:    "gpt-4.1",
	}
	if err := vault.SaveUserKeys(context.Background(), "uid-123", want); err != nil {
		t.Fatalf("SaveUserKeys: %v", err)
	}

	got, err := vault.GetUserKeys(context.Background(), "uid-123")
	if err != nil {
		t.Fatalf("GetUserKeys: %v", err)
	}
	if *got != *want {
		t.Fatalf("bundle mismatch: got %+v, want %+v", got, want)
	}
}

func TestFirestoreLibraryPrefs(t *testing.T) {
	t.Setenv("GOOGLE_OAUTH_ACCESS_TOKEN", "test-oauth-token")

	prefsDocs := map[string]firestoreDocument{}

	mockFS := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-oauth-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		const basePrefix = "/projects/quiver-guitar/databases/(default)/documents/"
		if !strings.HasPrefix(r.URL.Path, basePrefix) {
			http.NotFound(w, r)
			return
		}
		rel := strings.TrimPrefix(r.URL.Path, basePrefix)

		switch {
		case strings.HasPrefix(rel, "users/") && strings.HasSuffix(rel, "/library_prefs/default"):
			uid := strings.TrimSuffix(strings.TrimPrefix(rel, "users/"), "/library_prefs/default")
			switch r.Method {
			case http.MethodGet:
				doc, ok := prefsDocs[uid]
				if !ok {
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(doc)
			case http.MethodPatch:
				var doc firestoreDocument
				_ = json.NewDecoder(r.Body).Decode(&doc)
				prefsDocs[uid] = doc
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(doc)
			default:
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			}

		default:
			http.NotFound(w, r)
		}
	}))
	defer mockFS.Close()

	store := NewFirestoreLibraryStore("quiver-guitar")
	store.BaseURL = mockFS.URL

	// Empty library prefs -> Save -> Get round-trip
	emptyPrefs, err := store.GetLibraryPrefs(context.Background(), "uid-42")
	if err != nil {
		t.Fatalf("GetLibraryPrefs (empty): %v", err)
	}
	if len(emptyPrefs.FavoriteSongIDs) != 0 || len(emptyPrefs.Folders) != 0 {
		t.Fatalf("expected empty prefs, got %+v", emptyPrefs)
	}

	wantPrefs := &model.UserLibraryPrefs{
		FavoriteSongIDs: []string{"fixture-song"},
		Folders: []model.SongFolder{
			{ID: "f1", Name: "Acoustic Set", Color: "#10b981", SongIDs: []string{"fixture-song"}, CreatedAt: "2026-12-23T00:00:00Z"},
		},
	}
	if err := store.SaveLibraryPrefs(context.Background(), "uid-42", wantPrefs); err != nil {
		t.Fatalf("SaveLibraryPrefs: %v", err)
	}
	gotPrefs, err := store.GetLibraryPrefs(context.Background(), "uid-42")
	if err != nil {
		t.Fatalf("GetLibraryPrefs: %v", err)
	}
	if len(gotPrefs.FavoriteSongIDs) != 1 || gotPrefs.FavoriteSongIDs[0] != "fixture-song" || len(gotPrefs.Folders) != 1 || gotPrefs.Folders[0].Name != "Acoustic Set" {
		t.Fatalf("prefs mismatch: got %+v", gotPrefs)
	}
}
