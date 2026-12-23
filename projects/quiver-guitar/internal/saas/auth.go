package saas

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	firebaseCertsURL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
	firebaseHTTP     = &http.Client{Timeout: 10 * time.Second}

	certCacheMu      sync.RWMutex
	certCacheKeys    map[string]*rsa.PublicKey
	certCacheExpiry  time.Time
	certCacheFetched time.Time
)

type jwtHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type firebaseTokenClaims struct {
	Aud   string `json:"aud"`
	Iss   string `json:"iss"`
	Sub   string `json:"sub"`
	Email string `json:"email"`
	Exp   int64  `json:"exp"`
	Iat   int64  `json:"iat"`
}

// VerifyFirebaseIDToken verifies a Firebase Auth JWT ID token using Google's public x509 certificates.
// It checks RS256 signature, exp, iat, aud == projectID, iss == "https://securetoken.google.com/" + projectID,
// and non-empty sub (uid).
func VerifyFirebaseIDToken(ctx context.Context, projectID, tokenString string) (uid, email string, err error) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return "", "", errors.New("firebase projectID is required")
	}
	tokenString = strings.TrimSpace(tokenString)
	parts := strings.Split(tokenString, ".")
	if len(parts) != 3 {
		return "", "", errors.New("invalid JWT format")
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return "", "", fmt.Errorf("decode jwt header: %w", err)
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil {
		return "", "", fmt.Errorf("parse jwt header: %w", err)
	}
	if hdr.Alg != "RS256" {
		return "", "", fmt.Errorf("unsupported jwt alg %q (expected RS256)", hdr.Alg)
	}
	if strings.TrimSpace(hdr.Kid) == "" {
		return "", "", errors.New("jwt header missing kid")
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", "", fmt.Errorf("decode jwt payload: %w", err)
	}
	var claims firebaseTokenClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return "", "", fmt.Errorf("parse jwt payload: %w", err)
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return "", "", fmt.Errorf("decode jwt signature: %w", err)
	}

	pubKey, err := getFirebasePublicKey(ctx, hdr.Kid)
	if err != nil {
		return "", "", err
	}

	signingInput := parts[0] + "." + parts[1]
	digest := sha256.Sum256([]byte(signingInput))
	if err := rsa.VerifyPKCS1v15(pubKey, crypto.SHA256, digest[:], sigBytes); err != nil {
		return "", "", fmt.Errorf("invalid jwt signature: %w", err)
	}

	now := time.Now().Unix()
	if claims.Exp <= now {
		return "", "", errors.New("firebase token is expired")
	}
	// Allow up to 5 minutes of clock skew on iat.
	if claims.Iat <= 0 || claims.Iat > now+300 {
		return "", "", errors.New("firebase token has invalid iat")
	}
	if claims.Aud != projectID {
		return "", "", fmt.Errorf("firebase token aud mismatch: got %q, want %q", claims.Aud, projectID)
	}
	expectedIss := "https://securetoken.google.com/" + projectID
	if claims.Iss != expectedIss {
		return "", "", fmt.Errorf("firebase token iss mismatch: got %q, want %q", claims.Iss, expectedIss)
	}
	if strings.TrimSpace(claims.Sub) == "" {
		return "", "", errors.New("firebase token missing sub")
	}

	return claims.Sub, claims.Email, nil
}

func getFirebasePublicKey(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	now := time.Now()
	certCacheMu.RLock()
	if certCacheKeys != nil && now.Before(certCacheExpiry) {
		if key, ok := certCacheKeys[kid]; ok {
			certCacheMu.RUnlock()
			return key, nil
		}
	}
	certCacheMu.RUnlock()

	if err := refreshFirebaseCerts(ctx); err != nil {
		return nil, err
	}

	certCacheMu.RLock()
	defer certCacheMu.RUnlock()
	key, ok := certCacheKeys[kid]
	if !ok {
		return nil, fmt.Errorf("unknown firebase signing key id %q", kid)
	}
	return key, nil
}

func refreshFirebaseCerts(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, firebaseCertsURL, nil)
	if err != nil {
		return fmt.Errorf("build firebase certs request: %w", err)
	}
	resp, err := firebaseHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("fetch firebase certs: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch firebase certs status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return fmt.Errorf("read firebase certs: %w", err)
	}

	var rawCerts map[string]string
	if err := json.Unmarshal(body, &rawCerts); err != nil {
		return fmt.Errorf("decode firebase certs json: %w", err)
	}

	parsed := make(map[string]*rsa.PublicKey, len(rawCerts))
	for kid, pemStr := range rawCerts {
		block, _ := pem.Decode([]byte(pemStr))
		if block == nil {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}
		if rsaKey, ok := cert.PublicKey.(*rsa.PublicKey); ok {
			parsed[kid] = rsaKey
		}
	}
	if len(parsed) == 0 {
		return errors.New("no valid RSA certificates returned by firebase")
	}

	ttl := parseCacheControlMaxAge(resp.Header.Get("Cache-Control"))
	if ttl <= 0 {
		ttl = time.Hour
	}

	now := time.Now()
	certCacheMu.Lock()
	certCacheKeys = parsed
	certCacheFetched = now
	certCacheExpiry = now.Add(ttl)
	certCacheMu.Unlock()
	return nil
}

func parseCacheControlMaxAge(header string) time.Duration {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(strings.ToLower(part))
		if strings.HasPrefix(part, "max-age=") {
			secsStr := strings.TrimPrefix(part, "max-age=")
			if secs, err := strconv.Atoi(strings.TrimSpace(secsStr)); err == nil && secs > 0 {
				return time.Duration(secs) * time.Second
			}
		}
	}
	return 0
}

// resetFirebaseCertCacheForTest clears cached Firebase certificates (used in unit tests).
func resetFirebaseCertCacheForTest() {
	certCacheMu.Lock()
	certCacheKeys = nil
	certCacheExpiry = time.Time{}
	certCacheFetched = time.Time{}
	certCacheMu.Unlock()
}
