package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

type melBayPack struct {
	Source   string          `json:"source"`
	Voicings []model.Voicing `json:"voicings"`
}

func main() {
	dbPath := flag.String("db", "", "optional path to Quiver Guitar SQLite DB to insert verified voicings")
	strict := flag.Bool("strict", false, "exit with non-zero status if any voicing fails checksum validation")
	flag.Parse()

	if flag.NArg() < 1 {
		fmt.Fprintf(os.Stderr, "Usage: melbay-import [--db <path/to/quiver-guitar.db>] [--strict] <voicings.json>\n")
		os.Exit(2)
	}
	inputPath := flag.Arg(0)

	raw, err := os.ReadFile(inputPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error reading %q: %v\n", inputPath, err)
		os.Exit(1)
	}

	voicings, defaultSource, err := parsePack(raw)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error parsing %q: %v\n", inputPath, err)
		os.Exit(1)
	}

	var store *db.Store
	if *dbPath != "" {
		store, err = db.Open(*dbPath)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error opening SQLite DB %q: %v\n", *dbPath, err)
			os.Exit(1)
		}
		defer store.Close()
	}

	ctx := context.Background()
	passed, failed, inserted := 0, 0, 0
	for i := range voicings {
		v := voicings[i]
		if v.Source == "" {
			if defaultSource != "" {
				v.Source = defaultSource
			} else {
				v.Source = "mel-bay"
			}
		}
		if err := model.ValidateVoicing(&v); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "FAIL [%d] chord=%q name=%q: %v\n", i, v.Chord, v.Name, err)
			continue
		}
		passed++
		if store != nil {
			if _, err := store.SaveVoicing(ctx, &v); err != nil {
				failed++
				passed--
				fmt.Fprintf(os.Stderr, "FAIL [%d] chord=%q (db save): %v\n", i, v.Chord, err)
				continue
			}
			inserted++
		}
	}

	fmt.Printf("Mel Bay Checksum Report (%s): total=%d passed=%d failed=%d", inputPath, len(voicings), passed, failed)
	if store != nil {
		fmt.Printf(" inserted=%d db=%s", inserted, *dbPath)
	}
	fmt.Println()

	if *strict && failed > 0 {
		os.Exit(1)
	}
}

func parsePack(raw []byte) ([]model.Voicing, string, error) {
	var arr []model.Voicing
	if err := json.Unmarshal(raw, &arr); err == nil {
		return arr, "", nil
	}
	var pack melBayPack
	if err := json.Unmarshal(raw, &pack); err != nil {
		return nil, "", err
	}
	return pack.Voicings, pack.Source, nil
}
