package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/joho/godotenv"
)

type fakeOpClient struct {
	exists      bool
	sections    map[string]map[string]string // section -> key -> value
	editCalls   [][]string
	createCalls int
}

func newFakeOpClient(sections map[string]map[string]string) *fakeOpClient {
	copied := make(map[string]map[string]string)
	for sec, kv := range sections {
		copied[sec] = make(map[string]string)
		for k, v := range kv {
			copied[sec][k] = v
		}
	}
	return &fakeOpClient{
		exists:   true,
		sections: copied,
	}
}

func (f *fakeOpClient) GetItem(item, vault string) ([]byte, error) {
	if !f.exists {
		return []byte("ERROR: item not found"), errors.New("not found")
	}
	var opItem OpItem
	for sec, kv := range f.sections {
		for k, v := range kv {
			field := struct {
				Label   string `json:"label"`
				Value   string `json:"value"`
				Section struct {
					Label string `json:"label"`
				} `json:"section"`
			}{
				Label: k,
				Value: v,
			}
			if sec != "unsectioned" {
				field.Section.Label = sec
			}
			opItem.Fields = append(opItem.Fields, field)
		}
	}
	return json.Marshal(opItem)
}

func (f *fakeOpClient) CreateItem(item, vault string) error {
	f.createCalls++
	f.exists = true
	if f.sections == nil {
		f.sections = make(map[string]map[string]string)
	}
	return nil
}

func (f *fakeOpClient) EditItem(item, vault string, assignments []string) error {
	cp := make([]string, len(assignments))
	copy(cp, assignments)
	f.editCalls = append(f.editCalls, cp)

	for _, a := range assignments {
		eq := strings.IndexByte(a, '=')
		if eq < 0 {
			continue
		}
		lhs := a[:eq]
		val := a[eq+1:]
		dot := strings.IndexByte(lhs, '.')
		if dot < 0 {
			continue
		}
		sec := lhs[:dot]
		key := lhs[dot+1:]
		if f.sections[sec] == nil {
			f.sections[sec] = make(map[string]string)
		}
		f.sections[sec][key] = val
	}
	return nil
}

func setupFakeWorkspace(t *testing.T) string {
	t.Helper()
	t.Setenv("QUIVER_HQ_ROOT", "")
	// Intentionally use a non-"quiver-hq" outer dir name to verify canonical "quiver-hq" prefix
	root := filepath.Join(t.TempDir(), "custom-clone-dir")
	markerDir := filepath.Join(root, "cmd", "quiver-secrets")
	if err := os.MkdirAll(markerDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(markerDir, "main.go"), []byte("package main\n"), 0644); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestCanonicalSectionNameRegardlessOfInvocationDir(t *testing.T) {
	root := setupFakeWorkspace(t)
	k1WebDir := filepath.Join(root, "projects", "k1", "web")
	popDir := filepath.Join(root, "projects", "popreminders.com")
	if err := os.MkdirAll(k1WebDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(popDir, 0755); err != nil {
		t.Fatal(err)
	}

	// Write .env.local in projects/k1/web and projects/popreminders.com
	if err := os.WriteFile(filepath.Join(k1WebDir, ".env.local"), []byte("FOO=bar\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(popDir, ".env.extra"), []byte("EXTRA_KEY=extra_val\n"), 0600); err != nil {
		t.Fatal(err)
	}

	// Ingest from 4 different invocation roots: workspace root, projects/, projects/k1, projects/k1/web
	roots := []string{
		root,
		filepath.Join(root, "projects"),
		filepath.Join(root, "projects", "k1"),
		k1WebDir,
	}
	for _, r := range roots {
		client := newFakeOpClient(nil)
		if err := ingestBatch(client, r, options{}); err != nil {
			t.Fatalf("ingestBatch(%s) failed: %v", r, err)
		}
		got := client.sections["quiver-hq/projects/k1/web"]["FOO"]
		if got != "bar" {
			t.Fatalf("ingest from %s wrote to wrong section; sections=%v", r, client.sections)
		}
		if len(client.sections) > 2 {
			t.Fatalf("unexpected extra sections from %s: %v", r, client.sections)
		}
		// Verify .env.tmpl always gets the canonical section
		tmpl, err := os.ReadFile(filepath.Join(k1WebDir, ".env.tmpl"))
		if err != nil {
			t.Fatal(err)
		}
		wantTmpl := "FOO={{ .quiver-hq/projects/k1/web.FOO }}\n"
		if string(tmpl) != wantTmpl {
			t.Fatalf("ingest from %s wrote tmpl %q, want %q", r, string(tmpl), wantTmpl)
		}
	}

	// Direct hydration (no template) from inside projects/popreminders.com must find quiver-hq/projects/popreminders_com_extra
	if err := os.Remove(filepath.Join(popDir, ".env.extra")); err != nil {
		t.Fatal(err)
	}
	client := newFakeOpClient(map[string]map[string]string{
		"quiver-hq/projects/popreminders_com_extra": {
			"EXTRA_KEY": "from_1password",
		},
	})
	if err := hydrateRecursive(client, popDir, options{}); err != nil {
		t.Fatalf("hydrateRecursive(%s) failed: %v", popDir, err)
	}
	gotEnv, err := godotenv.Read(filepath.Join(popDir, ".env.extra"))
	if err != nil {
		t.Fatalf("expected .env.extra to be hydrated: %v", err)
	}
	if gotEnv["EXTRA_KEY"] != "from_1password" {
		t.Fatalf("got EXTRA_KEY=%q, want from_1password", gotEnv["EXTRA_KEY"])
	}
}

func TestHydrateFromBehindTemplateDoesNotDropNewerOrLocalKeys(t *testing.T) {
	root := setupFakeWorkspace(t)
	projDir := filepath.Join(root, "projects", "k1", "web")
	if err := os.MkdirAll(projDir, 0755); err != nil {
		t.Fatal(err)
	}

	// Behind .env.tmpl only knows about OLD_KEY
	staleTmpl := "OLD_KEY={{ .quiver-hq/projects/k1/web.OLD_KEY }}\n"
	if err := os.WriteFile(filepath.Join(projDir, ".env.tmpl"), []byte(staleTmpl), 0644); err != nil {
		t.Fatal(err)
	}
	// Existing .env.local has OLD_KEY, a local-only key, and a differing key
	localContent := "OLD_KEY=old_val\nLOCAL_ONLY=keep_me\nCONFLICT_KEY=local_version\nPLACEHOLDER_KEY={{ .quiver-hq/projects/k1/web.PLACEHOLDER_KEY }}\n"
	if err := os.WriteFile(filepath.Join(projDir, ".env.local"), []byte(localContent), 0600); err != nil {
		t.Fatal(err)
	}

	client := newFakeOpClient(map[string]map[string]string{
		"quiver-hq/projects/k1/web": {
			"OLD_KEY":         "old_val",
			"NEW_REMOTE_KEY":  "brand_new",
			"CONFLICT_KEY":    "remote_version",
			"PLACEHOLDER_KEY": "resolved_now",
		},
	})

	// 1. Default hydrate (no --force): pulls NEW_REMOTE_KEY, resolves PLACEHOLDER_KEY,
	// preserves LOCAL_ONLY, and does NOT overwrite CONFLICT_KEY.
	if err := hydrateRecursive(client, projDir, options{}); err != nil {
		t.Fatalf("hydrateRecursive failed: %v", err)
	}
	gotEnv, err := godotenv.Read(filepath.Join(projDir, ".env.local"))
	if err != nil {
		t.Fatal(err)
	}
	if gotEnv["OLD_KEY"] != "old_val" {
		t.Errorf("OLD_KEY=%q, want old_val", gotEnv["OLD_KEY"])
	}
	if gotEnv["NEW_REMOTE_KEY"] != "brand_new" {
		t.Errorf("NEW_REMOTE_KEY=%q, want brand_new (behind .env.tmpl must not drop newer 1Password keys)", gotEnv["NEW_REMOTE_KEY"])
	}
	if gotEnv["LOCAL_ONLY"] != "keep_me" {
		t.Errorf("LOCAL_ONLY=%q, want keep_me (local-only key must be preserved)", gotEnv["LOCAL_ONLY"])
	}
	if gotEnv["CONFLICT_KEY"] != "local_version" {
		t.Errorf("CONFLICT_KEY=%q, want local_version without --force", gotEnv["CONFLICT_KEY"])
	}
	if gotEnv["PLACEHOLDER_KEY"] != "resolved_now" {
		t.Errorf("PLACEHOLDER_KEY=%q, want resolved_now", gotEnv["PLACEHOLDER_KEY"])
	}

	// 2. Hydrate with --force: overwrites CONFLICT_KEY with remote_version while STILL keeping LOCAL_ONLY.
	if err := hydrateRecursive(client, projDir, options{force: true}); err != nil {
		t.Fatalf("hydrateRecursive --force failed: %v", err)
	}
	gotEnv, err = godotenv.Read(filepath.Join(projDir, ".env.local"))
	if err != nil {
		t.Fatal(err)
	}
	if gotEnv["CONFLICT_KEY"] != "remote_version" {
		t.Errorf("CONFLICT_KEY=%q, want remote_version with --force", gotEnv["CONFLICT_KEY"])
	}
	if gotEnv["LOCAL_ONLY"] != "keep_me" {
		t.Errorf("LOCAL_ONLY=%q, want keep_me even with --force", gotEnv["LOCAL_ONLY"])
	}
}

func TestHydrateFallbackFromStaleSectionNameInTemplate(t *testing.T) {
	root := setupFakeWorkspace(t)
	projDir := filepath.Join(root, "projects", "k1", "web")
	if err := os.MkdirAll(projDir, 0755); err != nil {
		t.Fatal(err)
	}

	// Template mistakenly saved with non-canonical section name "k1/web"
	if err := os.WriteFile(filepath.Join(projDir, ".env.tmpl"), []byte("SECRET_A={{ .k1/web.SECRET_A }}\n"), 0644); err != nil {
		t.Fatal(err)
	}

	client := newFakeOpClient(map[string]map[string]string{
		"quiver-hq/projects/k1/web": {
			"SECRET_A": "from_canonical",
		},
	})

	if err := hydrateRecursive(client, projDir, options{}); err != nil {
		t.Fatalf("hydrateRecursive failed: %v", err)
	}
	gotEnv, err := godotenv.Read(filepath.Join(projDir, ".env.local"))
	if err != nil {
		t.Fatal(err)
	}
	if gotEnv["SECRET_A"] != "from_canonical" {
		t.Fatalf("SECRET_A=%q, want from_canonical", gotEnv["SECRET_A"])
	}
}

func TestIngestFromBehindCheckoutProtectsRemoteAndTemplate(t *testing.T) {
	root := setupFakeWorkspace(t)
	projDir := filepath.Join(root, "projects", "wiley", "web")
	if err := os.MkdirAll(projDir, 0755); err != nil {
		t.Fatal(err)
	}

	// Behind local .env.local: stale value for SHARED_KEY, missing NEW_REMOTE_KEY, has BRAND_NEW_LOCAL and an unresolved placeholder
	localContent := strings.Join([]string{
		"SHARED_KEY=stale_local_value",
		"BRAND_NEW_LOCAL=fresh_local_secret",
		"UNRESOLVED={{ .quiver-hq/projects/wiley/web.UNRESOLVED }}",
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(projDir, ".env.local"), []byte(localContent), 0600); err != nil {
		t.Fatal(err)
	}

	client := newFakeOpClient(map[string]map[string]string{
		"quiver-hq/projects/wiley/web": {
			"SHARED_KEY":     "newer_remote_value",
			"NEW_REMOTE_KEY": "remote_only_secret",
		},
	})

	// Without --force: must NOT overwrite SHARED_KEY, must ingest BRAND_NEW_LOCAL, must NOT ingest UNRESOLVED,
	// and must keep NEW_REMOTE_KEY in .env.tmpl.
	if err := ingestBatch(client, projDir, options{}); err != nil {
		t.Fatalf("ingestBatch failed: %v", err)
	}
	sec := client.sections["quiver-hq/projects/wiley/web"]
	if sec["SHARED_KEY"] != "newer_remote_value" {
		t.Errorf("SHARED_KEY was overwritten without --force: got %q", sec["SHARED_KEY"])
	}
	if sec["BRAND_NEW_LOCAL"] != "fresh_local_secret" {
		t.Errorf("BRAND_NEW_LOCAL was not ingested: got %q", sec["BRAND_NEW_LOCAL"])
	}
	if _, exists := sec["UNRESOLVED"]; exists {
		t.Errorf("UNRESOLVED placeholder should not have been ingested")
	}

	tmplBytes, err := os.ReadFile(filepath.Join(projDir, ".env.tmpl"))
	if err != nil {
		t.Fatal(err)
	}
	tmplStr := string(tmplBytes)
	if !strings.Contains(tmplStr, "NEW_REMOTE_KEY={{ .quiver-hq/projects/wiley/web.NEW_REMOTE_KEY }}") {
		t.Errorf(".env.tmpl dropped NEW_REMOTE_KEY from 1Password:\n%s", tmplStr)
	}
	if !strings.Contains(tmplStr, "BRAND_NEW_LOCAL={{ .quiver-hq/projects/wiley/web.BRAND_NEW_LOCAL }}") {
		t.Errorf(".env.tmpl missing BRAND_NEW_LOCAL:\n%s", tmplStr)
	}

	// With --force: overwrites SHARED_KEY in 1Password
	if err := ingestBatch(client, projDir, options{force: true}); err != nil {
		t.Fatalf("ingestBatch --force failed: %v", err)
	}
	if client.sections["quiver-hq/projects/wiley/web"]["SHARED_KEY"] != "stale_local_value" {
		t.Errorf("SHARED_KEY should be overwritten with --force")
	}
}

func TestDryRunMakesNoChanges(t *testing.T) {
	root := setupFakeWorkspace(t)
	projDir := filepath.Join(root, "projects", "trikin", "web")
	if err := os.MkdirAll(projDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, ".env.local"), []byte("A=1\n"), 0600); err != nil {
		t.Fatal(err)
	}

	client := newFakeOpClient(map[string]map[string]string{
		"quiver-hq/projects/trikin/web": {
			"B": "2",
		},
	})

	if err := ingestBatch(client, projDir, options{dryRun: true}); err != nil {
		t.Fatal(err)
	}
	if len(client.editCalls) != 0 {
		t.Errorf("expected 0 edit calls on dry-run ingest, got %d", len(client.editCalls))
	}
	if _, err := os.Stat(filepath.Join(projDir, ".env.tmpl")); !os.IsNotExist(err) {
		t.Errorf("dry-run ingest should not create .env.tmpl")
	}

	if err := hydrateRecursive(client, projDir, options{dryRun: true}); err != nil {
		t.Fatal(err)
	}
	gotEnv, err := godotenv.Read(filepath.Join(projDir, ".env.local"))
	if err != nil {
		t.Fatal(err)
	}
	if _, hasB := gotEnv["B"]; hasB {
		t.Errorf("dry-run hydrate should not modify .env.local")
	}
}

func TestIngestSkipsNodeModulesAndHiddenDirs(t *testing.T) {
	root := setupFakeWorkspace(t)
	nmDir := filepath.Join(root, "projects", "k1", "node_modules", "some-pkg")
	gitDir := filepath.Join(root, "projects", "k1", ".git")
	if err := os.MkdirAll(nmDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(gitDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nmDir, ".env.local"), []byte("NOISE=1\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(gitDir, ".env.local"), []byte("NOISE=2\n"), 0600); err != nil {
		t.Fatal(err)
	}

	client := newFakeOpClient(nil)
	if err := ingestBatch(client, root, options{}); err != nil {
		t.Fatal(err)
	}
	if len(client.editCalls) != 0 {
		t.Errorf("expected node_modules and .git to be skipped, got edits: %v", client.editCalls)
	}
}

func TestParseArgsFlexibleFlagOrder(t *testing.T) {
	cmd, paths, opts, err := parseArgs([]string{"hydrate", "projects/k1", "--force", "-n"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cmd != "hydrate" || !opts.force || !opts.dryRun || len(paths) != 1 || paths[0] != "projects/k1" {
		t.Fatalf("unexpected parse result: cmd=%q paths=%v opts=%+v", cmd, paths, opts)
	}

	cmd, _, _, err = parseArgs([]string{"--help"})
	if err != nil || cmd != "help" {
		t.Fatalf("expected --help to return help without error, got cmd=%q err=%v", cmd, err)
	}
}
