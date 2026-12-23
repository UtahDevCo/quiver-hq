package saas

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

// ParseKMSKey converts a configured QUIVER_KMS_KEY string into a 32-byte AES-256 key.
// Accepts 32-byte base64, 64-char hex, or derives a 32-byte key via SHA-256 for arbitrary strings.
// Returns nil, nil when raw is empty.
func ParseKMSKey(raw string) ([]byte, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}

	// Try standard and URL-safe base64 encodings for an exact 32-byte key.
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		if decoded, err := enc.DecodeString(trimmed); err == nil && len(decoded) == 32 {
			return decoded, nil
		}
	}

	// Try 64-character hex string -> 32 bytes.
	if len(trimmed) == 64 {
		if decoded, err := hex.DecodeString(trimmed); err == nil && len(decoded) == 32 {
			return decoded, nil
		}
	}

	// Fallback: derive deterministic 32-byte key via SHA-256.
	sum := sha256.Sum256([]byte(trimmed))
	key := make([]byte, 32)
	copy(key, sum[:])
	return key, nil
}

// LoadKMSKeyFromEnv loads the 32-byte AES-256 key from QUIVER_KMS_KEY.
func LoadKMSKeyFromEnv() ([]byte, error) {
	return ParseKMSKey(os.Getenv("QUIVER_KMS_KEY"))
}

// EncryptString encrypts plaintext with AES-256-GCM using a random 12-byte nonce
// and returns base64(nonce || ciphertext || tag).
func EncryptString(key []byte, plaintext string) (string, error) {
	if len(key) != 32 {
		return "", fmt.Errorf("aes-256-gcm requires a 32-byte key, got %d bytes", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", fmt.Errorf("init aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("init gcm: %w", err)
	}

	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("generate nonce: %w", err)
	}

	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptString decrypts a base64(nonce || ciphertext || tag) string encrypted by EncryptString.
func DecryptString(key []byte, ciphertext string) (string, error) {
	if len(key) != 32 {
		return "", fmt.Errorf("aes-256-gcm requires a 32-byte key, got %d bytes", len(key))
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(ciphertext))
	if err != nil {
		return "", fmt.Errorf("decode base64 ciphertext: %w", err)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return "", fmt.Errorf("init aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("init gcm: %w", err)
	}

	minLen := gcm.NonceSize() + gcm.Overhead()
	if len(raw) < minLen {
		return "", errors.New("ciphertext too short")
	}

	nonce := raw[:gcm.NonceSize()]
	ct := raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, ct, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt aes-gcm: %w", err)
	}
	return string(plain), nil
}
