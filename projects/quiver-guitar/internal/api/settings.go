package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/saas"
)

const (
	settingActiveProvider = "active_provider"
	settingGeminiAPIKey   = "gemini_api_key"
	settingGeminiModel    = "gemini_model"
	settingClaudeAPIKey   = "claude_api_key"
	settingClaudeModel    = "claude_model"
	settingOpenAIAPIKey   = "openai_api_key"
	settingOpenAIModel    = "openai_model"

	defaultProvider    = "gemini"
	defaultGeminiModel = "gemini-4-hydrogen"
	defaultClaudeModel = "claude-sonnet-4-6"
	defaultOpenAIModel = "gpt-4.1"

	encryptedSettingPrefix = "enc:v1:"
)

type settingsStatusResponse struct {
	HasGeminiAPIKey bool   `json:"hasGeminiApiKey"`
	HasClaudeAPIKey bool   `json:"hasClaudeApiKey"`
	HasOpenAIAPIKey bool   `json:"hasOpenaiApiKey"`
	KeySource       string `json:"keySource"` // "env" | "db" | "firestore" | "none"
	ActiveProvider  string `json:"activeProvider"`
	ActiveModel     string `json:"activeModel"`
	GeminiModel     string `json:"geminiModel"`
	ClaudeModel     string `json:"claudeModel"`
	OpenAIModel     string `json:"openaiModel"`
	KeyStorageMode  string `json:"keyStorageMode"` // "firestore-encrypted" | "sqlite-encrypted" | "sqlite-local"
	Mode            string `json:"mode"`
	Authenticated   bool   `json:"authenticated"`
}

type resolvedOMRSettings struct {
	ActiveProvider string
	ActiveAPIKey   string
	ActiveModel    string
	KeySource      string

	GeminiAPIKey string
	ClaudeAPIKey string
	OpenAIAPIKey string

	GeminiModel string
	ClaudeModel string
	OpenAIModel string

	KeyStorageMode string
	Authenticated  bool
}

func normalizeProvider(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case "claude":
		return "claude"
	case "openai":
		return "openai"
	case "gemini":
		return "gemini"
	default:
		return ""
	}
}

func normalizeGeminiModel(raw string) string {
	trimmed := strings.TrimSpace(raw)
	switch trimmed {
	case "gemini-2.5-flash":
		return "gemini-4-hydrogen"
	case "gemini-2.5-pro":
		return "gemini-4-neon"
	default:
		return trimmed
	}
}

func (s *Server) decryptLocalSetting(val string) string {
	trimmed := strings.TrimSpace(val)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, encryptedSettingPrefix) {
		if len(s.KMSKey) != 32 {
			return ""
		}
		plain, err := saas.DecryptString(s.KMSKey, strings.TrimPrefix(trimmed, encryptedSettingPrefix))
		if err != nil {
			return ""
		}
		return strings.TrimSpace(plain)
	}
	return trimmed
}

func (s *Server) encryptLocalSetting(val string) (string, error) {
	trimmed := strings.TrimSpace(val)
	if trimmed == "" {
		return "", nil
	}
	if len(s.KMSKey) == 32 {
		enc, err := saas.EncryptString(s.KMSKey, trimmed)
		if err != nil {
			return "", err
		}
		return encryptedSettingPrefix + enc, nil
	}
	return trimmed, nil
}

func (s *Server) resolveLocalKey(ctx context.Context, dbSettingKey, envVar string) (apiKey, source string) {
	if raw, err := s.Store.GetSetting(ctx, dbSettingKey); err == nil {
		if dec := s.decryptLocalSetting(raw); dec != "" {
			return dec, "db"
		}
	}
	if envKey := strings.TrimSpace(os.Getenv(envVar)); envKey != "" {
		return envKey, "env"
	}
	return "", "none"
}

func (s *Server) resolveAllSettings(ctx context.Context) resolvedOMRSettings {
	res := resolvedOMRSettings{
		ActiveProvider: defaultProvider,
		GeminiModel:    defaultGeminiModel,
		ClaudeModel:    defaultClaudeModel,
		OpenAIModel:    defaultOpenAIModel,
		KeySource:      "none",
	}

	if s.Mode == "saas" {
		res.KeyStorageMode = "firestore-encrypted"
		uid := authUIDFromContext(ctx)
		if uid == "" {
			res.Authenticated = false
			res.ActiveModel = res.GeminiModel
			return res
		}
		res.Authenticated = true
		if s.KeyVault != nil && len(s.KMSKey) == 32 {
			if bundle, err := s.KeyVault.GetUserKeys(ctx, uid); err == nil && bundle != nil {
				if p := normalizeProvider(bundle.ActiveProvider); p != "" {
					res.ActiveProvider = p
				}
				res.GeminiAPIKey = strings.TrimSpace(bundle.GeminiAPIKey)
				res.ClaudeAPIKey = strings.TrimSpace(bundle.ClaudeAPIKey)
				res.OpenAIAPIKey = strings.TrimSpace(bundle.OpenAIAPIKey)
				if m := normalizeGeminiModel(bundle.GeminiModel); m != "" {
					res.GeminiModel = m
				}
				if m := strings.TrimSpace(bundle.ClaudeModel); m != "" {
					res.ClaudeModel = m
				}
				if m := strings.TrimSpace(bundle.OpenAIModel); m != "" {
					res.OpenAIModel = m
				}
			}
		}
		switch res.ActiveProvider {
		case "claude":
			res.ActiveAPIKey = res.ClaudeAPIKey
			res.ActiveModel = res.ClaudeModel
		case "openai":
			res.ActiveAPIKey = res.OpenAIAPIKey
			res.ActiveModel = res.OpenAIModel
		default:
			res.ActiveAPIKey = res.GeminiAPIKey
			res.ActiveModel = res.GeminiModel
		}
		if res.ActiveAPIKey != "" {
			res.KeySource = "firestore"
		}
		return res
	}

	// Local mode (SQLite + env fallbacks)
	res.Authenticated = true
	if len(s.KMSKey) == 32 {
		res.KeyStorageMode = "sqlite-encrypted"
	} else {
		res.KeyStorageMode = "sqlite-local"
	}

	if dbProv, err := s.Store.GetSetting(ctx, settingActiveProvider); err == nil {
		if p := normalizeProvider(dbProv); p != "" {
			res.ActiveProvider = p
		}
	}

	geminiKey, geminiSrc := s.resolveLocalKey(ctx, settingGeminiAPIKey, "GEMINI_API_KEY")
	claudeKey, claudeSrc := s.resolveLocalKey(ctx, settingClaudeAPIKey, "ANTHROPIC_API_KEY")
	openaiKey, openaiSrc := s.resolveLocalKey(ctx, settingOpenAIAPIKey, "OPENAI_API_KEY")
	res.GeminiAPIKey = geminiKey
	res.ClaudeAPIKey = claudeKey
	res.OpenAIAPIKey = openaiKey

	if dbModel, err := s.Store.GetSetting(ctx, settingGeminiModel); err == nil {
		if m := normalizeGeminiModel(dbModel); m != "" {
			res.GeminiModel = m
		}
	}
	if res.GeminiModel == defaultGeminiModel {
		if envModel := strings.TrimSpace(os.Getenv("GEMINI_OMR_MODEL")); envModel != "" {
			// Only override with env when no explicit DB model was saved.
			if dbModel, err := s.Store.GetSetting(ctx, settingGeminiModel); err != nil || strings.TrimSpace(dbModel) == "" {
				res.GeminiModel = normalizeGeminiModel(envModel)
			}
		}
	}

	if dbModel, err := s.Store.GetSetting(ctx, settingClaudeModel); err == nil {
		if m := strings.TrimSpace(dbModel); m != "" {
			res.ClaudeModel = m
		}
	}
	if dbModel, err := s.Store.GetSetting(ctx, settingOpenAIModel); err == nil {
		if m := strings.TrimSpace(dbModel); m != "" {
			res.OpenAIModel = m
		}
	}

	switch res.ActiveProvider {
	case "claude":
		res.ActiveAPIKey = claudeKey
		res.ActiveModel = res.ClaudeModel
		res.KeySource = claudeSrc
	case "openai":
		res.ActiveAPIKey = openaiKey
		res.ActiveModel = res.OpenAIModel
		res.KeySource = openaiSrc
	default:
		res.ActiveAPIKey = geminiKey
		res.ActiveModel = res.GeminiModel
		res.KeySource = geminiSrc
	}

	return res
}

func (s *Server) toSettingsResponse(res resolvedOMRSettings) settingsStatusResponse {
	return settingsStatusResponse{
		HasGeminiAPIKey: res.GeminiAPIKey != "",
		HasClaudeAPIKey: res.ClaudeAPIKey != "",
		HasOpenAIAPIKey: res.OpenAIAPIKey != "",
		KeySource:       res.KeySource,
		ActiveProvider:  res.ActiveProvider,
		ActiveModel:     res.ActiveModel,
		GeminiModel:     res.GeminiModel,
		ClaudeModel:     res.ClaudeModel,
		OpenAIModel:     res.OpenAIModel,
		KeyStorageMode:  res.KeyStorageMode,
		Mode:            s.Mode,
		Authenticated:   res.Authenticated,
	}
}

func (s *Server) resolveActiveOMRConfig(ctx context.Context) (provider, apiKey, modelName string) {
	res := s.resolveAllSettings(ctx)
	return res.ActiveProvider, res.ActiveAPIKey, res.ActiveModel
}

func (s *Server) resolveGeminiConfigWithSource(ctx context.Context) (apiKey, keySource, modelName string) {
	res := s.resolveAllSettings(ctx)
	return res.GeminiAPIKey, res.KeySource, res.GeminiModel
}

func (s *Server) resolveGeminiConfig(ctx context.Context) (apiKey, modelName string) {
	apiKey, _, modelName = s.resolveGeminiConfigWithSource(ctx)
	return apiKey, modelName
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	res := s.resolveAllSettings(r.Context())
	writeJSON(w, http.StatusOK, s.toSettingsResponse(res))
}

func (s *Server) handleUpdateSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ActiveProvider *string `json:"activeProvider"`
		GeminiAPIKey   *string `json:"geminiApiKey"`
		ClaudeAPIKey   *string `json:"claudeApiKey"`
		OpenAIAPIKey   *string `json:"openaiApiKey"`
		GeminiModel    *string `json:"geminiModel"`
		ClaudeModel    *string `json:"claudeModel"`
		OpenAIModel    *string `json:"openaiModel"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid settings payload: "+err.Error())
		return
	}

	if body.ActiveProvider != nil {
		if normalizeProvider(*body.ActiveProvider) == "" {
			writeError(w, http.StatusBadRequest, "invalid activeProvider (expected gemini, claude, or openai)")
			return
		}
	}

	if s.Mode == "saas" {
		uid := authUIDFromContext(r.Context())
		if uid == "" {
			writeError(w, http.StatusUnauthorized, "authentication required to update settings in saas mode")
			return
		}
		if s.KeyVault == nil || len(s.KMSKey) != 32 {
			writeError(w, http.StatusInternalServerError, "saas key vault is not configured (missing QUIVER_KMS_KEY)")
			return
		}
		bundle, err := s.KeyVault.GetUserKeys(r.Context(), uid)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load encrypted user keys: "+err.Error())
			return
		}
		if body.ActiveProvider != nil {
			bundle.ActiveProvider = normalizeProvider(*body.ActiveProvider)
		}
		if body.GeminiAPIKey != nil {
			bundle.GeminiAPIKey = strings.TrimSpace(*body.GeminiAPIKey)
		}
		if body.ClaudeAPIKey != nil {
			bundle.ClaudeAPIKey = strings.TrimSpace(*body.ClaudeAPIKey)
		}
		if body.OpenAIAPIKey != nil {
			bundle.OpenAIAPIKey = strings.TrimSpace(*body.OpenAIAPIKey)
		}
		if body.GeminiModel != nil {
			bundle.GeminiModel = strings.TrimSpace(*body.GeminiModel)
		}
		if body.ClaudeModel != nil {
			bundle.ClaudeModel = strings.TrimSpace(*body.ClaudeModel)
		}
		if body.OpenAIModel != nil {
			bundle.OpenAIModel = strings.TrimSpace(*body.OpenAIModel)
		}
		if err := s.KeyVault.SaveUserKeys(r.Context(), uid, bundle); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save encrypted user keys: "+err.Error())
			return
		}

		res := s.resolveAllSettings(r.Context())
		writeJSON(w, http.StatusOK, s.toSettingsResponse(res))
		return
	}

	// Local mode persistence (SQLite)
	if body.ActiveProvider != nil {
		if err := s.Store.SetSetting(r.Context(), settingActiveProvider, normalizeProvider(*body.ActiveProvider)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save activeProvider: "+err.Error())
			return
		}
	}
	if body.GeminiAPIKey != nil {
		enc, err := s.encryptLocalSetting(*body.GeminiAPIKey)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt geminiApiKey: "+err.Error())
			return
		}
		if err := s.Store.SetSetting(r.Context(), settingGeminiAPIKey, enc); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save geminiApiKey: "+err.Error())
			return
		}
	}
	if body.ClaudeAPIKey != nil {
		enc, err := s.encryptLocalSetting(*body.ClaudeAPIKey)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt claudeApiKey: "+err.Error())
			return
		}
		if err := s.Store.SetSetting(r.Context(), settingClaudeAPIKey, enc); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save claudeApiKey: "+err.Error())
			return
		}
	}
	if body.OpenAIAPIKey != nil {
		enc, err := s.encryptLocalSetting(*body.OpenAIAPIKey)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt openaiApiKey: "+err.Error())
			return
		}
		if err := s.Store.SetSetting(r.Context(), settingOpenAIAPIKey, enc); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save openaiApiKey: "+err.Error())
			return
		}
	}
	if body.GeminiModel != nil {
		if err := s.Store.SetSetting(r.Context(), settingGeminiModel, strings.TrimSpace(*body.GeminiModel)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save geminiModel: "+err.Error())
			return
		}
	}
	if body.ClaudeModel != nil {
		if err := s.Store.SetSetting(r.Context(), settingClaudeModel, strings.TrimSpace(*body.ClaudeModel)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save claudeModel: "+err.Error())
			return
		}
	}
	if body.OpenAIModel != nil {
		if err := s.Store.SetSetting(r.Context(), settingOpenAIModel, strings.TrimSpace(*body.OpenAIModel)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save openaiModel: "+err.Error())
			return
		}
	}

	res := s.resolveAllSettings(r.Context())
	writeJSON(w, http.StatusOK, s.toSettingsResponse(res))
}
