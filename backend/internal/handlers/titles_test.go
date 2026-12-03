package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"files/internal/tmdb"

	"github.com/gin-gonic/gin"
)

// fakeLookup answers with what it's given and records what it was asked.
type fakeLookup struct {
	titles  []tmdb.Title
	details *tmdb.Details
	err     error

	searched string
	asked    struct {
		media string
		id    int
	}
	calls int
}

func (lookup *fakeLookup) Search(_ context.Context, query string) ([]tmdb.Title, error) {
	lookup.calls++
	lookup.searched = query
	return lookup.titles, lookup.err
}

func (lookup *fakeLookup) Details(_ context.Context, media string, id int) (*tmdb.Details, error) {
	lookup.calls++
	lookup.asked.media, lookup.asked.id = media, id
	return lookup.details, lookup.err
}

func getTitles(handler gin.HandlerFunc, query url.Values) *httptest.ResponseRecorder {
	return serve(handler, "", httptest.NewRequest(http.MethodGet, "/?"+query.Encode(), nil))
}

func TestTitleLookupStatus(t *testing.T) {
	withLookup := decodeResponse[struct{ Available bool }](t, getTitles(NewTitlesHandler(&fakeLookup{}).Status, nil))
	if !withLookup.Available {
		t.Error("with a lookup: available = false")
	}
	without := decodeResponse[struct{ Available bool }](t, getTitles(NewTitlesHandler(nil).Status, nil))
	if without.Available {
		t.Error("without a lookup: available = true")
	}
}

func TestTitleLookupIsUnavailableWithoutAKey(t *testing.T) {
	handler := NewTitlesHandler(nil)
	for name, endpoint := range map[string]gin.HandlerFunc{
		"search": handler.Search, "details": handler.Details,
	} {
		response := getTitles(endpoint, url.Values{"q": {"dune"}, "media": {"tv"}, "id": {"1"}})
		if response.Code != http.StatusServiceUnavailable {
			t.Errorf("%s: status %d, want 503", name, response.Code)
		}
	}
}

func TestTitleSearchAsksForTheName(t *testing.T) {
	lookup := &fakeLookup{}
	response := getTitles(NewTitlesHandler(lookup).Search, url.Values{"q": {"  severance  "}})
	assertStatus(t, response, http.StatusOK)
	if lookup.searched != "severance" {
		t.Errorf("searched for %q, want the name without the spaces around it", lookup.searched)
	}
}

func TestTitleSearchRefusesAMissingOrOverlongName(t *testing.T) {
	lookup := &fakeLookup{}
	handler := NewTitlesHandler(lookup).Search
	for _, query := range []string{"", "   ", strings.Repeat("a", maxTitleQueryChars+1)} {
		assertStatus(t, getTitles(handler, url.Values{"q": {query}}), http.StatusBadRequest)
	}
	if lookup.calls != 0 {
		t.Errorf("the lookup was asked %d times, want never", lookup.calls)
	}
	// The limit counts characters, not bytes.
	assertStatus(t, getTitles(handler, url.Values{"q": {strings.Repeat("ž", maxTitleQueryChars)}}), http.StatusOK)
}

// The names of the fields as the browser reads them (types/index.ts): decoding
// into a struct would take them whatever their case.
func TestTitleAnswersAreNamedAsTheBrowserReadsThem(t *testing.T) {
	lookup := &fakeLookup{
		titles: []tmdb.Title{{ID: 1, Media: tmdb.MediaMovie, Name: "Heat", Year: "1995", Poster: "p", Backdrop: "b", Overview: "o"}},
		details: &tmdb.Details{
			Title:       tmdb.Title{ID: 95396, Media: tmdb.MediaTV, Name: "Severance", Year: "2022", Poster: "p", Backdrop: "b", Overview: "o"},
			Link:        "l",
			Genres:      []string{"Drama"},
			Episodes:    []int{9, 10},
			NextEpisode: &tmdb.Airing{Season: 3, Episode: 1, Date: "2027-01-17"},
			Score:       8.4,
			IMDb:        "i",
			Trailer:     "t",
		},
	}
	handler := NewTitlesHandler(lookup)
	response := getTitles(handler.Search, url.Values{"q": {"heat"}})
	if got, want := response.Body.String(), `{"results":[{"id":1,"media":"movie","title":"Heat","year":"1995","poster":"p","backdrop":"b","overview":"o"}]}`; got != want {
		t.Errorf("search:\n got %s\nwant %s", got, want)
	}
	response = getTitles(handler.Details, url.Values{"media": {"tv"}, "id": {"95396"}})
	if got, want := response.Body.String(), `{"id":95396,"media":"tv","title":"Severance","year":"2022","poster":"p","backdrop":"b","overview":"o",`+
		`"link":"l","genres":["Drama"],"episodes":[9,10],"nextEpisode":{"season":3,"episode":1,"date":"2027-01-17"},"score":8.4,"imdb":"i","trailer":"t"}`; got != want {
		t.Errorf("details:\n got %s\nwant %s", got, want)
	}
}

func TestTitleDetailsAsksForTheTitle(t *testing.T) {
	lookup := &fakeLookup{details: &tmdb.Details{}}
	for _, media := range []string{tmdb.MediaTV, tmdb.MediaMovie} {
		assertStatus(t, getTitles(NewTitlesHandler(lookup).Details, url.Values{"media": {media}, "id": {"95396"}}), http.StatusOK)
		if lookup.asked.media != media || lookup.asked.id != 95396 {
			t.Errorf("asked for %+v", lookup.asked)
		}
	}
}

func TestTitleDetailsRefusesBadParameters(t *testing.T) {
	lookup := &fakeLookup{details: &tmdb.Details{}}
	handler := NewTitlesHandler(lookup).Details
	for name, query := range map[string]url.Values{
		"no media":            {"id": {"1"}},
		"another catalogue":   {"media": {"person"}, "id": {"1"}},
		"a path as media":     {"media": {"tv/../person"}, "id": {"1"}},
		"no id":               {"media": {"tv"}},
		"an id that's a name": {"media": {"tv"}, "id": {"severance"}},
		"a path as id":        {"media": {"tv"}, "id": {"1/credits"}},
		"zero":                {"media": {"tv"}, "id": {"0"}},
		"a negative id":       {"media": {"tv"}, "id": {"-4"}},
	} {
		if response := getTitles(handler, query); response.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", name, response.Code)
		}
	}
	if lookup.calls != 0 {
		t.Errorf("the lookup was asked %d times, want never", lookup.calls)
	}
}

func TestTitleLookupFailuresAreAnsweredWithoutTheirDetails(t *testing.T) {
	const secret = "0123456789abcdef0123456789abcdef"
	for name, testCase := range map[string]struct {
		err        error
		wantStatus int
	}{
		"no such title":   {tmdb.ErrNotFound, http.StatusNotFound},
		"too many":        {tmdb.ErrBusy, http.StatusServiceUnavailable},
		"key refused":     {tmdb.ErrKeyRefused, http.StatusBadGateway},
		"unreachable":     {tmdb.ErrUnreachable, http.StatusBadGateway},
		"anything else":   {errors.New("dial tcp: api_key=" + secret), http.StatusBadGateway},
		"browser gave up": {context.Canceled, 499},
	} {
		lookup := &fakeLookup{err: testCase.err}
		handler := NewTitlesHandler(lookup)
		for endpointName, response := range map[string]*httptest.ResponseRecorder{
			"search":  getTitles(handler.Search, url.Values{"q": {"dune"}}),
			"details": getTitles(handler.Details, url.Values{"media": {"tv"}, "id": {"1"}}),
		} {
			if response.Code != testCase.wantStatus {
				t.Errorf("%s, %s: status %d, want %d", name, endpointName, response.Code, testCase.wantStatus)
			}
			if strings.Contains(response.Body.String(), secret) || strings.Contains(response.Body.String(), "dial tcp") {
				t.Errorf("%s, %s: the answer carries the server's error: %s", name, endpointName, response.Body)
			}
		}
	}
}

func TestWatchlistFilesAreText(t *testing.T) {
	// The browser's text editor and the versioned save both go by this type.
	for _, extension := range []string{".watchlist", ".todo", ".kanban"} {
		if mime := mimeByExt(extension); mime != "text/plain" {
			t.Errorf("mimeByExt(%q) = %q, want text/plain", extension, mime)
		}
	}
}
