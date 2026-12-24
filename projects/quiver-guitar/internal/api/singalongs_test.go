package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestSingalongIsPublicAndOnlyItsOwnerCanChangeIt(t *testing.T) {
	ts := startHosted(t, t.TempDir())
	send := func(user, method, path, body string, want int) []byte {
		t.Helper()
		status, raw := call(t, ts, user, method, path, "application/json", strings.NewReader(body))
		if status != want {
			t.Fatalf("%s %s as %q: %d %s", method, path, user, status, raw)
		}
		return raw
	}
	var song model.SongAST
	if err := json.Unmarshal(send("ann", "POST", "/api/songs", `{"title":"Campfire","artist":"Ann","source":"my-scan.pdf","tempo":90,
		"timeSignature":{"numerator":4,"denominator":4},"tuning":{"id":"e-standard","name":"E Standard","strings":[40,45,50,55,59,64]},
		"sections":[{"id":"a","name":"","measures":[{"index":0,"beats":[{"duration":1,"chord":"C","lyric":"La","notes":[{"string":2,"fret":1}]}]}]}]}`, http.StatusCreated), &song); err != nil {
		t.Fatal(err)
	}
	body := `{"title":"Friday","songIds":["` + song.ID + `","gone"]}`
	send("", "POST", "/api/singalongs", body, http.StatusUnauthorized)
	send("ann", "POST", "/api/singalongs", `{"songIds":["gone"]}`, http.StatusBadRequest)
	var rec model.SingalongRecord
	if err := json.Unmarshal(send("ann", "POST", "/api/singalongs", body, http.StatusCreated), &rec); err != nil {
		t.Fatal(err)
	}
	link := "/api/singalongs/" + rec.Code

	raw := string(send("", "GET", link, "", http.StatusOK))
	for _, private := range []string{"ownerUid", "my-scan", `"fret"`} {
		if strings.Contains(raw, private) {
			t.Errorf("public copy holds %s: %s", private, raw)
		}
	}
	var set model.Singalong
	if err := json.Unmarshal([]byte(raw), &set); err != nil {
		t.Fatal(err)
	}
	if beat := set.Songs[0].Sections[0].Measures[0].Beats[0]; set.Title != "Friday" || len(set.Songs) != 1 || beat.Lyric != "La" || beat.Chord != "C" {
		t.Errorf("public copy: %s", raw)
	}

	send("bob", "PUT", link, `{"title":"Mine","songIds":["amazing-grace"]}`, http.StatusNotFound)
	send("bob", "DELETE", link, "", http.StatusNotFound)
	if got := string(send("bob", "GET", "/api/singalongs", "", http.StatusOK)); strings.TrimSpace(got) != "[]" {
		t.Errorf("bob sees %s", got)
	}
	send("ann", "PUT", link, strings.Replace(body, "Friday", "Saturday", 1), http.StatusOK)
	if raw := string(send("", "GET", link, "", http.StatusOK)); !strings.Contains(raw, "Saturday") {
		t.Errorf("the link kept the old title: %s", raw)
	}
	send("ann", "DELETE", link, "", http.StatusNoContent)
	send("", "GET", link, "", http.StatusNotFound)
	send("", "GET", "/api/singalongs/..%2Fshares", "", http.StatusNotFound)
}

func TestSingalongCodes(t *testing.T) {
	for range 200 {
		if code := newCode(); !singalongCode.MatchString(code) {
			t.Fatalf("code %q", code)
		}
	}
}
