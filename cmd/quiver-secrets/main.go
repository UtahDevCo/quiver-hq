package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/joho/godotenv"
)

const itemName = "quiver-hq"
const vaultName = "Dev"

type options struct {
	force  bool
	dryRun bool
}

type opClient interface {
	GetItem(item, vault string) ([]byte, error)
	CreateItem(item, vault string) error
	EditItem(item, vault string, assignments []string) error
}

type cliOpClient struct{}

func (c cliOpClient) GetItem(item, vault string) ([]byte, error) {
	cmd := exec.Command("op", "item", "get", item, "--vault", vault, "--format", "json")
	return cmd.CombinedOutput()
}

func (c cliOpClient) CreateItem(item, vault string) error {
	cmd := exec.Command("op", "item", "create", "--category", "API Credential", "--title", item, "--vault", vault)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("failed to create 1Password item: %v\nOutput: %s", err, string(out))
	}
	return nil
}

func (c cliOpClient) EditItem(item, vault string, assignments []string) error {
	args := append([]string{"item", "edit", item, "--vault", vault}, assignments...)
	cmd := exec.Command("op", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("failed to run 'op item edit': %v\nOutput: %s", err, string(out))
	}
	return nil
}

type OpItem struct {
	Fields []struct {
		Label   string `json:"label"`
		Value   string `json:"value"`
		Section struct {
			Label string `json:"label"`
		} `json:"section"`
	} `json:"fields"`
}

func usage() {
	fmt.Println("Usage: quiver-secrets [ingest|hydrate] [--force|-f] [--dry-run|-n] [path1] [path2] ...")
}

func parseArgs(rawArgs []string) (string, []string, options, error) {
	if len(rawArgs) == 0 {
		return "", nil, options{}, fmt.Errorf("missing command")
	}

	command := rawArgs[0]
	if command == "--help" || command == "-h" || command == "help" {
		return "help", nil, options{}, nil
	}
	var paths []string
	var opts options

	for _, arg := range rawArgs[1:] {
		switch arg {
		case "--force", "-f":
			opts.force = true
		case "--dry-run", "-n":
			opts.dryRun = true
		case "--help", "-h":
			return "help", nil, opts, nil
		default:
			if strings.HasPrefix(arg, "-") {
				return "", nil, opts, fmt.Errorf("unknown flag: %s", arg)
			}
			paths = append(paths, arg)
		}
	}

	if len(paths) == 0 {
		paths = []string{"."}
	}
	return command, paths, opts, nil
}

func main() {
	command, paths, opts, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		usage()
		os.Exit(1)
	}
	if command == "help" {
		usage()
		return
	}

	client := cliOpClient{}

	for _, path := range paths {
		absPath, err := filepath.Abs(path)
		if err != nil {
			log.Fatalf("failed to get absolute path for %s: %v", path, err)
		}

		switch command {
		case "ingest":
			if err := ingestBatch(client, absPath, opts); err != nil {
				log.Fatalf("ingest failed for %s: %v", path, err)
			}
		case "hydrate":
			if err := hydrateRecursive(client, absPath, opts); err != nil {
				log.Fatalf("hydrate failed for %s: %v", path, err)
			}
		default:
			fmt.Fprintf(os.Stderr, "Unknown command: %s\n", command)
			usage()
			os.Exit(1)
		}
	}
}

// findWorkspaceRoot locates the quiver-hq repository root for a given path so
// section names are always canonical regardless of the current working directory
// or path argument passed on the CLI.
func findWorkspaceRoot(startPath string) (string, bool) {
	if envRoot := os.Getenv("QUIVER_HQ_ROOT"); envRoot != "" {
		if absRoot, err := filepath.Abs(envRoot); err == nil {
			if isWithinDir(absRoot, startPath) {
				return absRoot, true
			}
		}
	}

	if root, ok := walkUpForWorkspaceRoot(startPath); ok {
		return root, true
	}

	if resolved, err := filepath.EvalSymlinks(startPath); err == nil && resolved != startPath {
		if root, ok := walkUpForWorkspaceRoot(resolved); ok {
			return root, true
		}
	}

	return "", false
}

func walkUpForWorkspaceRoot(startPath string) (string, bool) {
	dir := startPath
	if info, err := os.Stat(dir); err == nil && !info.IsDir() {
		dir = filepath.Dir(dir)
	}

	for {
		marker := filepath.Join(dir, "cmd", "quiver-secrets", "main.go")
		if _, err := os.Stat(marker); err == nil {
			return dir, true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

func isWithinDir(base, target string) bool {
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return false
	}
	return rel == "." || (!strings.HasPrefix(rel, ".."+string(filepath.Separator)) && rel != "..")
}

// computeSectionName returns the canonical 1Password section name for dirPath.
// Inside a quiver-hq checkout, it is always anchored to the quiver-hq root
// (e.g. "quiver-hq/projects/k1/web"), regardless of the invocation path.
func computeSectionName(workspaceRoot string, fallbackRoot string, dirPath string) (string, error) {
	var prefix string
	var baseRoot string
	if workspaceRoot != "" && isWithinDir(workspaceRoot, dirPath) {
		prefix = itemName
		baseRoot = workspaceRoot
	} else {
		prefix = filepath.Base(fallbackRoot)
		baseRoot = fallbackRoot
	}

	relPath, err := filepath.Rel(baseRoot, dirPath)
	if err != nil {
		return "", err
	}

	sectionName := filepath.Join(prefix, relPath)
	sectionName = filepath.Clean(sectionName)
	sectionName = filepath.ToSlash(sectionName)
	sectionName = strings.ReplaceAll(sectionName, ".", "_")
	return sectionName, nil
}

func sectionNameForEnv(baseSection, envFilename string) (string, bool, error) {
	switch envFilename {
	case ".env.local":
		return baseSection, true, nil
	case ".env.extra":
		return baseSection + "_extra", false, nil
	case ".env.personal":
		return baseSection + "_personal", false, nil
	default:
		return "", false, fmt.Errorf("unsupported env file: %s", envFilename)
	}
}

func envFilenameForTemplate(tmplFilename string) (string, error) {
	switch tmplFilename {
	case ".env.tmpl":
		return ".env.local", nil
	case ".env.extra.tmpl":
		return ".env.extra", nil
	case ".env.personal.tmpl":
		return ".env.personal", nil
	default:
		return "", fmt.Errorf("unsupported template file: %s", tmplFilename)
	}
}

func shouldSkipDir(path, rootPath string, info os.FileInfo) bool {
	if !info.IsDir() || path == rootPath {
		return false
	}
	name := info.Name()
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch name {
	case "node_modules", "dist", "build", "venv", "target", "__pycache__":
		return true
	}
	return false
}

func isUnresolvedPlaceholder(val string) bool {
	trimmed := strings.TrimSpace(val)
	return strings.HasPrefix(trimmed, "{{ .") && strings.HasSuffix(trimmed, "}}")
}

func parseOpItemSecrets(raw []byte) (map[string]map[string]string, error) {
	var item OpItem
	if err := json.Unmarshal(raw, &item); err != nil {
		return nil, err
	}

	secrets := make(map[string]map[string]string)
	for _, f := range item.Fields {
		section := f.Section.Label
		if section == "" {
			section = "unsectioned"
		}
		if _, ok := secrets[section]; !ok {
			secrets[section] = make(map[string]string)
		}
		secrets[section][f.Label] = f.Value
	}
	return secrets, nil
}

func ingestBatch(client opClient, rootPath string, opts options) error {
	var envFiles []string
	err := filepath.Walk(rootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if shouldSkipDir(path, rootPath, info) {
			return filepath.SkipDir
		}
		if !info.IsDir() && (info.Name() == ".env.local" || info.Name() == ".env.extra" || info.Name() == ".env.personal") {
			envFiles = append(envFiles, path)
		}
		return nil
	})
	if err != nil {
		return err
	}

	if len(envFiles) == 0 {
		fmt.Printf("No matching env files (.env.local, .env.extra, .env.personal) found in %s\n", rootPath)
		return nil
	}

	workspaceRoot, foundRoot := findWorkspaceRoot(rootPath)
	if !foundRoot {
		fmt.Printf("Warning: could not locate quiver-hq workspace root for %s; section names will be relative to %s\n", rootPath, filepath.Base(rootPath))
	}

	// Fetch existing 1Password item (or create it if it genuinely does not exist)
	existingSecrets := make(map[string]map[string]string)
	checkOut, err := client.GetItem(itemName, vaultName)
	if err != nil {
		// Only create the item if it genuinely doesn't exist. Any other error
		// (e.g. duplicate items, auth failure) should be surfaced to the user
		// rather than silently creating yet another duplicate.
		outStr := string(checkOut)
		if !strings.Contains(outStr, "isn't an item") && !strings.Contains(outStr, "not found") {
			return fmt.Errorf("unexpected error checking 1Password item '%s': %v\nOutput: %s", itemName, err, outStr)
		}
		if opts.dryRun {
			fmt.Printf("[dry-run] Would create 1Password item '%s' in vault '%s'\n", itemName, vaultName)
		} else {
			fmt.Printf("Creating 1Password item '%s' as API Credential...\n", itemName)
			if err := client.CreateItem(itemName, vaultName); err != nil {
				return err
			}
		}
	} else {
		parsed, err := parseOpItemSecrets(checkOut)
		if err != nil {
			return fmt.Errorf("failed to parse 1Password item '%s': %w", itemName, err)
		}
		existingSecrets = parsed
	}

	sort.Strings(envFiles)
	for _, envPath := range envFiles {
		if err := ingestFile(client, workspaceRoot, rootPath, envPath, existingSecrets, opts); err != nil {
			fmt.Printf("Warning: failed to ingest %s: %v\n", envPath, err)
		}
	}

	return nil
}

func ingestFile(client opClient, workspaceRoot, rootPath, envPath string, existingSecrets map[string]map[string]string, opts options) error {
	env, err := godotenv.Read(envPath)
	if err != nil {
		return fmt.Errorf("failed to parse dotenv file: %w", err)
	}

	baseSection, err := computeSectionName(workspaceRoot, rootPath, filepath.Dir(envPath))
	if err != nil {
		return err
	}

	sectionName, writeTmpl, err := sectionNameForEnv(baseSection, filepath.Base(envPath))
	if err != nil {
		return err
	}

	remoteSection := existingSecrets[sectionName]
	if remoteSection == nil {
		remoteSection = make(map[string]string)
	}

	localKeys := make([]string, 0, len(env))
	for k := range env {
		localKeys = append(localKeys, k)
	}
	sort.Strings(localKeys)

	var assignments []string
	pendingUpdates := make(map[string]string)

	for _, k := range localKeys {
		v := env[k]
		if isUnresolvedPlaceholder(v) {
			fmt.Printf("Warning: skipping %s.%s (local value is an unresolved template placeholder)\n", sectionName, k)
			continue
		}

		remoteVal, exists := remoteSection[k]
		if !exists || remoteVal == "" {
			assignments = append(assignments, fmt.Sprintf("%s.%s=%s", sectionName, k, v))
			pendingUpdates[k] = v
		} else if remoteVal == v {
			continue
		} else if opts.force {
			fmt.Printf("Overwriting %s.%s in 1Password (--force)\n", sectionName, k)
			assignments = append(assignments, fmt.Sprintf("%s.%s=%s", sectionName, k, v))
			pendingUpdates[k] = v
		} else {
			fmt.Printf("Warning: skipping %s.%s (1Password has a different value; run with --force to overwrite)\n", sectionName, k)
		}
	}

	if len(assignments) > 0 {
		if opts.dryRun {
			fmt.Printf("[dry-run] Would ingest %d key(s) from %s into 1Password item '%s' section '%s'\n", len(assignments), envPath, itemName, sectionName)
		} else {
			fmt.Printf("Ingesting %d key(s) from %s into 1Password item '%s' section '%s'...\n", len(assignments), envPath, itemName, sectionName)
			if err := client.EditItem(itemName, vaultName, assignments); err != nil {
				return err
			}
			if existingSecrets[sectionName] == nil {
				existingSecrets[sectionName] = make(map[string]string)
			}
			for k, v := range pendingUpdates {
				existingSecrets[sectionName][k] = v
			}
		}
	} else {
		fmt.Printf("No new 1Password updates needed for %s (section '%s')\n", envPath, sectionName)
	}

	// Create/Update template ONLY for .env.local, preserving keys already in 1Password
	// so ingesting from an outdated checkout never drops newer keys from .env.tmpl.
	if writeTmpl {
		tmplKeySet := make(map[string]bool)
		for k := range env {
			tmplKeySet[k] = true
		}
		preservedFromRemote := 0
		for k := range remoteSection {
			if !tmplKeySet[k] {
				tmplKeySet[k] = true
				preservedFromRemote++
			}
		}

		keys := make([]string, 0, len(tmplKeySet))
		for k := range tmplKeySet {
			keys = append(keys, k)
		}
		sort.Strings(keys)

		var sb strings.Builder
		for _, k := range keys {
			fmt.Fprintf(&sb, "%s={{ .%s.%s }}\n", k, sectionName, k)
		}
		newTmplContent := sb.String()
		tmplPath := filepath.Join(filepath.Dir(envPath), ".env.tmpl")

		if preservedFromRemote > 0 {
			fmt.Printf("Preserved %d key(s) from 1Password section '%s' in %s (run hydrate to pull them locally)\n", preservedFromRemote, sectionName, tmplPath)
		}

		existingTmpl, readErr := os.ReadFile(tmplPath)
		if readErr == nil && string(existingTmpl) == newTmplContent {
			return nil
		}

		if opts.dryRun {
			fmt.Printf("[dry-run] Would create/update template at %s\n", tmplPath)
		} else {
			if err := os.WriteFile(tmplPath, []byte(newTmplContent), 0644); err != nil {
				return err
			}
			fmt.Printf("Created/Updated template at %s\n", tmplPath)
		}
	}

	return nil
}

func hydrateRecursive(client opClient, rootPath string, opts options) error {
	fmt.Printf("Fetching 1Password item '%s' from vault '%s'...\n", itemName, vaultName)
	output, err := client.GetItem(itemName, vaultName)
	if err != nil {
		return fmt.Errorf("failed to get item from 1Password: %v\nOutput: %s", err, string(output))
	}

	secrets, err := parseOpItemSecrets(output)
	if err != nil {
		return err
	}

	workspaceRoot, foundRoot := findWorkspaceRoot(rootPath)
	if !foundRoot {
		fmt.Printf("Warning: could not locate quiver-hq workspace root for %s; section names will be relative to %s\n", rootPath, filepath.Base(rootPath))
	}

	// Build map of canonical sectionName -> directory path
	dirMap := make(map[string]string)
	err = filepath.Walk(rootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if shouldSkipDir(path, rootPath, info) {
			return filepath.SkipDir
		}
		if info.IsDir() {
			secName, err := computeSectionName(workspaceRoot, rootPath, path)
			if err != nil {
				return err
			}
			dirMap[secName] = path
		}
		return nil
	})
	if err != nil {
		return err
	}

	handledFiles := make(map[string]bool)

	// 1. Hydrate directories with templates first, also merging any newer keys
	// present in the directory's canonical 1Password section so a behind
	// .env.tmpl never drops keys.
	err = filepath.Walk(rootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if shouldSkipDir(path, rootPath, info) {
			return filepath.SkipDir
		}
		if !info.IsDir() && (info.Name() == ".env.tmpl" || info.Name() == ".env.extra.tmpl" || info.Name() == ".env.personal.tmpl") {
			envName, err := envFilenameForTemplate(info.Name())
			if err != nil {
				return err
			}
			dirPath := filepath.Dir(path)
			targetPath := filepath.Join(dirPath, envName)
			handledFiles[targetPath] = true

			baseSec, err := computeSectionName(workspaceRoot, rootPath, dirPath)
			if err != nil {
				return err
			}
			canonicalSec, _, err := sectionNameForEnv(baseSec, envName)
			if err != nil {
				return err
			}

			if err := hydrateTemplateFile(path, targetPath, canonicalSec, secrets, opts); err != nil {
				fmt.Printf("Warning: failed to hydrate %s: %v\n", path, err)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}

	// 2. Direct hydration from 1Password sections (for dirs without a template)
	sectionNames := make([]string, 0, len(secrets))
	for sectionName := range secrets {
		sectionNames = append(sectionNames, sectionName)
	}
	sort.Strings(sectionNames)

	for _, sectionName := range sectionNames {
		fields := secrets[sectionName]
		if len(fields) == 0 {
			continue
		}

		var baseSecName string
		var envName string

		if strings.HasSuffix(sectionName, "_extra") {
			baseSecName = strings.TrimSuffix(sectionName, "_extra")
			envName = ".env.extra"
		} else if strings.HasSuffix(sectionName, "_personal") {
			baseSecName = strings.TrimSuffix(sectionName, "_personal")
			envName = ".env.personal"
		} else {
			baseSecName = sectionName
			envName = ".env.local"
		}

		dirPath, exists := dirMap[baseSecName]
		if !exists {
			continue
		}

		targetPath := filepath.Join(dirPath, envName)
		if handledFiles[targetPath] {
			continue
		}

		if err := hydrateDirectFile(targetPath, sectionName, fields, opts); err != nil {
			fmt.Printf("Warning: failed to hydrate %s: %v\n", targetPath, err)
		}
	}

	return nil
}

func hydrateTemplateFile(tmplPath, targetPath, canonicalSection string, secrets map[string]map[string]string, opts options) error {
	fmt.Printf("Hydrating %s...\n", tmplPath)
	tmplContent, err := os.ReadFile(tmplPath)
	if err != nil {
		return err
	}

	remoteEnv := make(map[string]string)
	referencedKeys := make(map[string]bool)
	var missingLines []string

	lines := strings.Split(string(tmplContent), "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		parts := strings.SplitN(line, "=", 2)
		if len(parts) != 2 {
			continue
		}
		key := strings.TrimSpace(parts[0])
		valTmpl := strings.TrimSpace(parts[1])
		referencedKeys[key] = true

		// Format: {{ .SectionName.KEY }}
		content := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(valTmpl, "{{ ."), "}}"))

		dotParts := strings.SplitN(content, ".", 2)
		var section, secretKey string
		if len(dotParts) == 2 {
			section = dotParts[0]
			secretKey = dotParts[1]
		} else {
			section = "unsectioned"
			secretKey = content
		}

		if sec, ok := secrets[section]; ok {
			if val, ok := sec[secretKey]; ok {
				remoteEnv[key] = val
				continue
			}
		}

		// Fallback: if template had a stale/non-canonical section name, check canonical section
		if canonicalSection != "" && section != canonicalSection {
			if sec, ok := secrets[canonicalSection]; ok {
				if val, ok := sec[secretKey]; ok {
					fmt.Printf("Note: %s.%s not found; resolved from canonical section %s.%s\n", section, secretKey, canonicalSection, secretKey)
					remoteEnv[key] = val
					continue
				}
			}
		}

		fmt.Printf("Warning: Secret %s.%s not found in 1Password\n", section, secretKey)
		missingLines = append(missingLines, line)
	}

	// Merge any additional keys present in the canonical 1Password section that
	// aren't listed in a potentially behind .env.tmpl.
	extraFromSection := 0
	if sec, ok := secrets[canonicalSection]; ok {
		for k, v := range sec {
			if !referencedKeys[k] {
				remoteEnv[k] = v
				extraFromSection++
			}
		}
	}
	if extraFromSection > 0 {
		fmt.Printf("Note: pulled %d additional key(s) from 1Password section '%s' not listed in %s\n", extraFromSection, canonicalSection, filepath.Base(tmplPath))
	}

	return mergeAndWriteEnv(targetPath, remoteEnv, missingLines, opts)
}

func hydrateDirectFile(targetPath, sectionName string, fields map[string]string, opts options) error {
	fmt.Printf("Hydrating %s directly from 1Password section '%s'...\n", targetPath, sectionName)
	return mergeAndWriteEnv(targetPath, fields, nil, opts)
}

// mergeAndWriteEnv merges remoteEnv from 1Password with any existing env file
// at targetPath so hydrate never silently deletes local-only keys or overwrites
// differing local values unless --force is passed.
func mergeAndWriteEnv(targetPath string, remoteEnv map[string]string, missingLines []string, opts options) error {
	localEnv := make(map[string]string)
	fileExisted := false
	if existing, err := godotenv.Read(targetPath); err == nil {
		localEnv = existing
		fileExisted = true
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("failed to read existing %s: %w", targetPath, err)
	}

	merged := make(map[string]string, len(localEnv)+len(remoteEnv))
	for k, v := range localEnv {
		merged[k] = v
	}

	remoteKeys := make([]string, 0, len(remoteEnv))
	for k := range remoteEnv {
		remoteKeys = append(remoteKeys, k)
	}
	sort.Strings(remoteKeys)

	addedCount := 0
	updatedCount := 0
	skippedCount := 0

	for _, k := range remoteKeys {
		remoteVal := remoteEnv[k]
		localVal, exists := localEnv[k]

		if !exists || localVal == "" || isUnresolvedPlaceholder(localVal) {
			if !exists || localVal != remoteVal {
				merged[k] = remoteVal
				addedCount++
			}
			continue
		}

		if localVal == remoteVal {
			continue
		}

		if opts.force {
			fmt.Printf("Overwriting %s in %s with 1Password value (--force)\n", k, targetPath)
			merged[k] = remoteVal
			updatedCount++
		} else {
			fmt.Printf("Warning: skipping %s in %s (local value differs from 1Password; run with --force to overwrite)\n", k, targetPath)
			skippedCount++
		}
	}

	// Preserve local-only keys not present in 1Password (and filter out any
	// missingLines whose key already has a real local value).
	localOnlyKeys := make([]string, 0)
	for k, v := range localEnv {
		if _, inRemote := remoteEnv[k]; !inRemote && !isUnresolvedPlaceholder(v) {
			localOnlyKeys = append(localOnlyKeys, k)
		}
	}
	sort.Strings(localOnlyKeys)
	if len(localOnlyKeys) > 0 {
		fmt.Printf("Preserved %d local-only key(s) in %s (%s)\n", len(localOnlyKeys), targetPath, strings.Join(localOnlyKeys, ", "))
	}

	var filteredMissing []string
	for _, line := range missingLines {
		parts := strings.SplitN(line, "=", 2)
		if len(parts) == 2 {
			k := strings.TrimSpace(parts[0])
			if existingVal, ok := merged[k]; ok && !isUnresolvedPlaceholder(existingVal) {
				continue
			}
			delete(merged, k)
		}
		filteredMissing = append(filteredMissing, line)
	}

	if fileExisted && addedCount == 0 && updatedCount == 0 && len(filteredMissing) == 0 {
		if skippedCount > 0 {
			fmt.Printf("Left %s unchanged (%d differing key(s) skipped; use --force to overwrite)\n", targetPath, skippedCount)
		} else {
			fmt.Printf("Up to date: %s\n", targetPath)
		}
		return nil
	}

	var output string
	if len(merged) > 0 {
		marshaled, err := godotenv.Marshal(merged)
		if err != nil {
			return err
		}
		output = marshaled
	}
	if len(filteredMissing) > 0 {
		if output != "" {
			output += "\n"
		}
		output += strings.Join(filteredMissing, "\n")
	}

	if opts.dryRun {
		fmt.Printf("[dry-run] Would write %s (%d added, %d overwritten, %d local-only preserved, %d skipped)\n",
			targetPath, addedCount, updatedCount, len(localOnlyKeys), skippedCount)
		return nil
	}

	if err := os.WriteFile(targetPath, []byte(output), 0600); err != nil {
		return err
	}

	fmt.Printf("Hydrated %s (%d added, %d overwritten, %d local-only preserved, %d skipped)\n",
		targetPath, addedCount, updatedCount, len(localOnlyKeys), skippedCount)
	return nil
}
