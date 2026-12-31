package pdfomr

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// lineOfMusic is one printed line of a test PDF, as the AI read it.
type lineOfMusic struct {
	PDF   string
	Page  int
	Line  int // counted from 1 on its page
	Time  int // which reading this is
	Bars  [][]model.Beat
	First int // the bar number printed on the line
	Cost  float64
	Took  float64 // seconds, for the try that worked
	Err   string  `json:",omitempty"`
}

func (l lineOfMusic) id() string { return fmt.Sprint(l.PDF, "/", l.Page, "/", l.Line, "/", l.Time) }

// TestReadLines pays an AI to read the private test pages the way the app does, and keeps what it
// says for TestAccuracy. It only runs when asked:
//
//	OMR_READ=beatles-020,pop-016@1+3,paranoid:2 go test ./internal/pdfomr -run TestReadLines
func TestReadLines(t *testing.T) {
	want := os.Getenv("OMR_READ")
	if want == "" {
		t.Skip("costs money")
	}
	dir := privatePages(t)
	name := cmpOr(os.Getenv("OMR_NAME"), "baseline")
	modelName := cmpOr(os.Getenv("OMR_MODEL"), DefaultModelForProvider("gemini"))
	thinking := cmpOr(os.Getenv("OMR_THINKING"), "low")
	type job struct {
		lineOfMusic
		strip strip
		of    int
	}
	// A run that was cut short is carried on, so nothing is paid for twice.
	file := filepath.Join(dir, "reads", name+".json")
	var reads []lineOfMusic
	if raw, err := os.ReadFile(file); err == nil {
		if err := json.Unmarshal(raw, &reads); err != nil {
			t.Fatal(err)
		}
	}
	reads = slices.DeleteFunc(reads, func(r lineOfMusic) bool { return r.Err != "" })
	have := map[string]bool{}
	for _, r := range reads {
		have[r.id()] = true
	}
	kept := len(reads)

	var jobs []job
	tmp := t.TempDir()
	for _, set := range strings.Split(want, ",") {
		pdf, times, _ := strings.Cut(set, ":")
		pdf, only, _ := strings.Cut(pdf, "@")
		repeats := 1
		if times != "" {
			repeats, _ = strconv.Atoi(times)
		}
		path := filepath.Join(dir, "pdf", pdf+".pdf")
		for page := 1; page <= DetectPageCount(path); page++ {
			out := filepath.Join(tmp, pdf, strconv.Itoa(page))
			pngs, err := RenderPagesToPNGAtDPI(path, page, page, layoutDPI, out)
			if err != nil {
				t.Fatal(err)
			}
			strips, err := slicePage(pngs[0], out, "line", true)
			if err != nil {
				t.Fatal(err)
			}
			for i, s := range strips {
				for r := range repeats {
					read := lineOfMusic{PDF: pdf, Page: page, Line: i + 1, Time: r}
					if !s.lost && !have[read.id()] && (only == "" || slices.Contains(strings.Split(only, "+"), strconv.Itoa(i+1))) {
						jobs = append(jobs, job{read, s, len(strips)})
					}
				}
			}
		}
	}
	reads = append(reads, make([]lineOfMusic, len(jobs))...)
	// Each line is kept as it comes, because a run can be stopped after it was paid for.
	var lock sync.Mutex
	save := func() {
		done := slices.DeleteFunc(slices.Clone(reads), func(r lineOfMusic) bool { return r.PDF == "" })
		raw, err := json.Marshal(done)
		if err == nil {
			err = os.WriteFile(file, raw, 0o600)
		}
		if err != nil {
			t.Error(err)
		}
	}
	client := &http.Client{}
	turns := make(chan struct{}, 24)
	var wg sync.WaitGroup
	for i, j := range jobs {
		wg.Go(func() {
			turns <- struct{}{}
			defer func() { <-turns }()
			if os.Getenv("OMR_NOHINT") != "" {
				j.strip.printed = nil
			}
			ask := buildOMRStripPrompt(model.SongbookTOCEntry{}, j.Page, j.Page, j.Line, j.of, true, j.strip.noTab, j.strip.numbered, j.strip.printed)
			try := func() (*geminiOMRPayload, geminiBatchUsage, error) {
				ctx, cancel := context.WithTimeout(context.Background(), testPatience)
				defer cancel()
				return askVision(ctx, client, "gemini", os.Getenv("GEMINI_API_KEY"), modelName, j.strip.path, ask, effort{thinking: thinking, flex: os.Getenv("OMR_FLEX") != ""})
			}
			began := time.Now()
			got, used, err := try()
			if err != nil {
				began = time.Now()
				got, used, err = try()
			}
			took := time.Since(began).Seconds()
			i += kept
			lock.Lock()
			defer func() { save(); lock.Unlock() }()
			reads[i] = j.lineOfMusic
			reads[i].Cost, reads[i].Took = used.CostUSD, took
			if err != nil {
				reads[i].Err = err.Error()
				return
			}
			reads[i].First = int(got.FirstBar)
			sections, _ := stitchAndNormalizeSections(got.Sections, model.StandardTunings["e-standard"].Strings)
			for _, s := range sections {
				for _, m := range s.Measures {
					reads[i].Bars = append(reads[i].Bars, m.Beats)
				}
			}
		})
	}
	wg.Wait()
	spent, failed := 0.0, 0
	for _, r := range reads[kept:] {
		spent += r.Cost
		if r.Err != "" {
			failed++
			t.Logf("%s page %d line %d: %s", r.PDF, r.Page, r.Line, r.Err)
		}
	}
	t.Logf("%d kept, %d lines read, %d failed, $%.2f, in %s", kept, len(jobs), failed, spent, file)
}

const testPatience = 100 * time.Second

// privatePages holds scans of copyrighted books, so it stays out of the repo.
func privatePages(t *testing.T) string {
	dir, err := filepath.Abs("../../data/private/omr-test")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dir); err != nil {
		t.Skip("no private test pages here")
	}
	return dir
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// TestWholeSongs reads the private test pages through the whole pipeline, second looks and all, and keeps
// the result where TestAccuracy and TestRhythm find it. OMR_SONGS lists the PDFs.
func TestWholeSongs(t *testing.T) {
	want := os.Getenv("OMR_SONGS")
	if want == "" {
		t.Skip("costs money")
	}
	dir := privatePages(t)
	name := cmpOr(os.Getenv("OMR_NAME"), "songs")
	modelName := cmpOr(os.Getenv("OMR_MODEL"), DefaultModelForProvider("gemini"))
	lineThinking = cmpOr(os.Getenv("OMR_THINKING"), lineThinking)
	var lock sync.Mutex
	var wg sync.WaitGroup
	turns := make(chan struct{}, 6)
	var reads []lineOfMusic
	spent, marked := 0.0, 0
	for _, set := range strings.Split(want, ",") {
		pdf, times, _ := strings.Cut(set, ":")
		repeats := max(1, func() int { n, _ := strconv.Atoi(times); return n }())
		for again := range repeats {
			wg.Go(func() {
				turns <- struct{}{}
				defer func() { <-turns }()
				path := filepath.Join(dir, "pdf", pdf+".pdf")
				music, err := FindPrintedBars(context.Background(), path)
				if err != nil {
					t.Error(err)
					return
				}
				page, first := map[int]int{}, map[int]int{}
				for _, b := range music.Bars {
					page[b.Line] = b.Page
					if first[b.Page] == 0 {
						first[b.Page] = b.Line
					}
				}
				began := time.Now()
				song, err := TranscribePDFWithProvider(context.Background(), "gemini", os.Getenv("GEMINI_API_KEY"), modelName, path, model.SongbookTOCEntry{})
				if err != nil {
					t.Errorf("%s: %v", pdf, err)
					return
				}
				lines := map[int][][]model.Beat{}
				lock.Lock()
				defer lock.Unlock()
				for _, s := range song.Sections {
					for _, m := range s.Measures {
						lines[m.Line] = append(lines[m.Line], m.Beats)
						if m.Check != "" {
							marked++
							t.Logf("marked %q: %s line %d bar %d", m.Check, pdf, m.Line, len(lines[m.Line]))
						}
					}
				}
				t.Logf("%s took %.0fs, $%.4f for %d lines", pdf, time.Since(began).Seconds(), song.TranscriptionUsage.EstimatedCostUSD, len(lines))
				spent += song.TranscriptionUsage.EstimatedCostUSD
				for line, bars := range lines {
					p := page[line]
					reads = append(reads, lineOfMusic{PDF: pdf, Page: p, Line: line - first[p] + 1, Time: again, Bars: bars, Cost: song.TranscriptionUsage.EstimatedCostUSD / float64(len(lines))})
				}
				raw, err := json.Marshal(reads)
				if err == nil {
					err = os.WriteFile(filepath.Join(dir, "reads", name+".json"), raw, 0o600)
				}
				if err != nil {
					t.Error(err)
				}
			})
		}
	}
	wg.Wait()
	t.Logf("%d lines, $%.2f, %d bars marked", len(reads), spent, marked)
}

// TestAccuracy scores a run of TestReadLines against the numbers printed on the page.
func TestAccuracy(t *testing.T) {
	name := cmpOr(os.Getenv("OMR_NAME"), "baseline")
	raw, err := os.ReadFile(filepath.Join(privatePages(t), "reads", name+".json"))
	if err != nil {
		t.Skip(err)
	}
	var reads []lineOfMusic
	if err := json.Unmarshal(raw, &reads); err != nil {
		t.Fatal(err)
	}
	printed := map[barPlace][]column{}
	onLine := map[barPlace]int{}
	exact := map[string][2]int{}
	for _, b := range testBars(t, os.Getenv("OMR_TILTED") == "") {
		at := barPlace{b.pdf, b.page, b.line, b.pos}
		numbers := readNumbers(b.img, b.ink, b.x0, b.x1, b.left, b.right)
		printed[at] = printedColumns(numbers, tabSpace(b.left, b.right))
		at.bar = 0
		onLine[at]++
		if len(b.words) == 0 {
			continue
		}
		for _, n := range numbers {
			tally := exact[b.pdf]
			tally[1]++
			for _, w := range b.words {
				if w.x >= float64(n.box.Min.X-2) && w.x <= float64(n.box.Max.X+2) && w.y >= float64(n.box.Min.Y-3) && w.y <= float64(n.box.Max.Y+3) && w.text == n.text {
					tally[0]++
					break
				}
			}
			exact[b.pdf] = tally
		}
	}
	t.Logf("our own reading against the exact files, right of read: %v", exact)
	for _, worn := range slices.Sorted(maps.Keys(wornCopies(printed))) {
		clean, _, _ := strings.Cut(worn, "~")
		bars, same, unsure := 0, 0, 0
		for at, c := range printed {
			if at.pdf != clean {
				continue
			}
			bars++
			at.pdf = worn
			if got, ok := printed[at]; ok && sameNotes(got, c) {
				same++
				if hasUnsure(got) {
					unsure++
				}
			}
		}
		t.Logf("our own reading of %s: %d of %d bars as on the clean page, %d with a number it wasn't sure of", worn, same, bars, unsure)
	}
	// The answers were checked by eye, so that a mistake of our own reading counts against it.
	answers := map[barPlace][]column{}
	var checked []struct {
		PDF             string
		Page, Line, Bar int
		Notes           [][]string
	}
	if raw, err = os.ReadFile(filepath.Join(privatePages(t), "answers.json")); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &checked); err != nil {
		t.Fatal(err)
	}
	onLine = map[barPlace]int{}
	ours, oursUnsure := 0, 0
	for _, a := range checked {
		at := barPlace{a.PDF, a.Page, a.Line, a.Bar}
		var bar []column
		for _, notes := range a.Notes {
			var c column
			for _, n := range notes {
				str, fret, _ := strings.Cut(strings.TrimPrefix(n, "("), "/")
				number, _ := strconv.Atoi(str)
				c = append(c, chordNote{str: number, fret: fret, optional: strings.HasPrefix(n, "(")})
			}
			bar = append(bar, c)
		}
		answers[at] = bar
		if sameNotes(printed[at], bar) {
			ours++
			if hasUnsure(printed[at]) {
				oursUnsure++
			}
		}
		at.bar = 0
		onLine[at]++
	}
	t.Logf("our own reading: %d of %d bars right, %d of them with a number it wasn't sure of", ours, len(checked), oursUnsure)
	type score struct {
		lines, wrongCount, bars, right int
		cost                           float64
	}
	scores := map[string]*score{}
	for _, r := range reads {
		if r.Err != "" {
			continue
		}
		s := scores[r.PDF]
		if s == nil {
			s = &score{}
			scores[r.PDF] = s
		}
		clean, _, _ := strings.Cut(r.PDF, "~")
		at := barPlace{clean, r.Page, r.Line, 0}
		if onLine[at] == 0 {
			continue
		}
		s.lines++
		s.cost += r.Cost
		s.bars += onLine[at]
		if len(r.Bars) != onLine[at] {
			s.wrongCount++
			t.Logf("  %s page %d line %d: %d bars read, %d printed", r.PDF, r.Page, r.Line, len(r.Bars), onLine[at])
			continue
		}
		for i, beats := range r.Bars {
			at.bar = i
			if cutOff[barPlace{r.PDF, r.Page, r.Line, i}] {
				s.bars--
				continue
			}
			if sameNotes(readColumns(beats), answers[at]) {
				s.right++
			} else if os.Getenv("OMR_SHOW") != "" {
				t.Logf("  %s page %d line %d bar %d reading %d\n    read    %v\n    printed %v", r.PDF, r.Page, r.Line, i+1, r.Time, readColumns(beats), answers[at])
			}
		}
	}
	var all score
	for _, pdf := range slices.Sorted(maps.Keys(scores)) {
		s := scores[pdf]
		t.Logf("%-12s %3d of %3d bars have the printed notes, %d of %d lines with the wrong number of bars, $%.4f a line", pdf, s.right, s.bars, s.wrongCount, s.lines, s.cost/float64(s.lines))
		all.right, all.bars, all.cost, all.lines = all.right+s.right, all.bars+s.bars, all.cost+s.cost, all.lines+s.lines
	}
	t.Logf("%s: %d of %d bars (%.1f%%), $%.4f a line", name, all.right, all.bars, 100*float64(all.right)/float64(all.bars), all.cost/float64(all.lines))
}

func (n chordNote) String() string {
	return strings.Repeat("(", min(1, len(n.fret)*b2i(n.optional))) + fmt.Sprintf("%d/%s", n.str, cmpOr(n.fret, "?"))
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// cutOff lists the bars that lost their last note off the edge when the page was tilted.
var cutOff = map[barPlace]bool{
	{"beatles-050~tilt", 1, 1, 2}: true,
	{"beatles-050~tilt", 1, 2, 2}: true,
}

type barPlace struct {
	pdf             string
	page, line, bar int
}

// wornCopies names the test pages that were made from a clean one, such as pop-035~faded.
func wornCopies(printed map[barPlace][]column) map[string]bool {
	worn := map[string]bool{}
	for at := range printed {
		if strings.Contains(at.pdf, "~") {
			worn[at.pdf] = true
		}
	}
	return worn
}

func hasUnsure(bar []column) bool {
	return slices.ContainsFunc(bar, func(c column) bool {
		return slices.ContainsFunc(c, func(n chordNote) bool { return n.fret == "" })
	})
}

// TestRhythm scores a run of TestReadLines on the lines whose timing was worked out by hand.
func TestRhythm(t *testing.T) {
	dir := privatePages(t)
	var known []struct {
		PDF  string
		Line int
		Bars [][]struct {
			At    float64 // in sixteenths from the start of the bar
			Notes []string
		}
	}
	var reads []lineOfMusic
	for file, into := range map[string]any{"timed-lines.json": &known, "reads/" + cmpOr(os.Getenv("OMR_NAME"), "baseline") + ".json": &reads} {
		raw, err := os.ReadFile(filepath.Join(dir, file))
		if err != nil {
			t.Skip(err)
		}
		if err := json.Unmarshal(raw, into); err != nil {
			t.Fatal(err)
		}
	}
	bars, notes, timed := 0, 0, 0
	for _, r := range reads {
		if r.Err != "" {
			continue
		}
		for _, k := range known {
			if r.PDF != k.PDF || r.Line != k.Line {
				continue
			}
			for i, bar := range k.Bars {
				var want, got []string
				for _, c := range bar {
					want = append(want, fmt.Sprintf("%.1f %v", c.At, slices.Sorted(slices.Values(c.Notes))))
				}
				if i < len(r.Bars) {
					at := 0.0
					for _, b := range r.Bars[i] {
						var chord []string
						for _, n := range b.Notes {
							if n.Technique != "t" {
								chord = append(chord, fmt.Sprintf("%d/%d", n.String, n.Fret))
							}
						}
						if len(chord) > 0 {
							got = append(got, fmt.Sprintf("%.1f %v", at, slices.Sorted(slices.Values(chord))))
						}
						length := 16 / float64(b.Duration)
						if b.Dotted {
							length *= 1.5
						}
						if b.Triplet {
							length *= 2.0 / 3
						}
						at += length
					}
				}
				untimed := func(all []string) (out []string) {
					for _, c := range all {
						out = append(out, c[strings.Index(c, " "):])
					}
					return out
				}
				bars++
				if slices.Equal(untimed(got), untimed(want)) {
					notes++
				}
				if slices.Equal(got, want) {
					timed++
				} else {
					t.Logf("  %s line %d bar %d reading %d\n    read %v\n    want %v", r.PDF, r.Line, i+1, r.Time, got, want)
				}
			}
		}
	}
	t.Logf("%s: %d of %d bars with the right notes, %d with the right rhythm too", cmpOr(os.Getenv("OMR_NAME"), "baseline"), notes, bars, timed)
}
