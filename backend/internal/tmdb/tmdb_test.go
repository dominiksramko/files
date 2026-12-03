package tmdb

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const shortKey = "0123456789abcdef0123456789abcdef"

// fakeTMDB serves canned answers by request path and counts the requests it gets.
type fakeTMDB struct {
	server   *httptest.Server
	requests atomic.Int32
	last     atomic.Pointer[http.Request]
}

func newFakeTMDB(t *testing.T, answers map[string]string) *fakeTMDB {
	t.Helper()
	fake := &fakeTMDB{}
	fake.server = httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		fake.requests.Add(1)
		fake.last.Store(request)
		answer, known := answers[request.URL.Path]
		if !known {
			http.Error(writer, `{"status_message":"The resource you requested could not be found."}`, http.StatusNotFound)
			return
		}
		writer.Header().Set("Content-Type", "application/json")
		_, _ = writer.Write([]byte(answer))
	}))
	t.Cleanup(fake.server.Close)
	return fake
}

func (fake *fakeTMDB) client(key string) *Client {
	client := New(key)
	client.apiBase = fake.server.URL
	return client
}

const searchAnswer = `{"page":1,"results":[
  {"id":95396,"media_type":"tv","name":" Severance ","first_air_date":"2022-02-17","poster_path":"/severance.jpg",
   "backdrop_path":"/severance-wide.jpg","overview":"Mark leads a team of office workers.","genre_ids":[18,9648],"original_language":"en","origin_country":["US"]},
  {"id":1245,"media_type":"person","name":"Adam Scott"},
  {"id":693134,"media_type":"movie","title":"Dune: Part Two","release_date":"2024-02-27","poster_path":null,
   "overview":"","genre_ids":[878,12],"original_language":"en"},
  {"id":209867,"media_type":"tv","name":"Frieren: Beyond Journey's End","first_air_date":"2023-09-29","poster_path":"/frieren.jpg",
   "genre_ids":[16,10759],"original_language":"ja","origin_country":["JP"]},
  {"id":372058,"media_type":"movie","title":"Your Name.","release_date":"2016-08-26","genre_ids":[16,10749],"original_language":"ja"},
  {"id":60625,"media_type":"tv","name":"Rick and Morty","first_air_date":"","poster_path":"../../etc/passwd",
   "backdrop_path":"/a/../b.jpg","genre_ids":[16,35],"original_language":"en","origin_country":["US"]}
]}`

func TestSearchListsMoviesAndSeries(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/search/multi": searchAnswer})
	titles, err := fake.client(shortKey).Search(context.Background(), "severance & co")
	if err != nil {
		t.Fatal(err)
	}
	want := []Title{
		{ID: 95396, Media: MediaTV, Name: "Severance", Year: "2022",
			Poster: "https://image.tmdb.org/t/p/w342/severance.jpg", Backdrop: "https://image.tmdb.org/t/p/w780/severance-wide.jpg",
			Overview: "Mark leads a team of office workers."},
		{ID: 693134, Media: MediaMovie, Name: "Dune: Part Two", Year: "2024"},
		{ID: 209867, Media: MediaTV, Name: "Frieren: Beyond Journey's End", Year: "2023",
			Poster: "https://image.tmdb.org/t/p/w342/frieren.jpg"},
		{ID: 372058, Media: MediaMovie, Name: "Your Name.", Year: "2016"},
		// No date; image paths that aren't a file name are left out.
		{ID: 60625, Media: MediaTV, Name: "Rick and Morty", Year: ""},
	}
	if !reflect.DeepEqual(titles, want) {
		t.Errorf("titles =\n%+v\nwant\n%+v", titles, want)
	}

	sent := fake.last.Load().URL.Query()
	if sent.Get("query") != "severance & co" || sent.Get("include_adult") != "false" || sent.Get("language") != "en-US" {
		t.Errorf("request parameters = %v", sent)
	}
}

func TestSearchWithNoMatchesIsAnEmptyList(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[]}`})
	titles, err := fake.client(shortKey).Search(context.Background(), "zzzz")
	if err != nil || titles == nil || len(titles) != 0 {
		t.Errorf("titles = %#v, err = %v; want an empty, non-nil list", titles, err)
	}
}

func TestKeyIsSentTheWayItsKindNeeds(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[]}`})

	if _, err := fake.client("  "+shortKey+"\n").Search(context.Background(), "short key"); err != nil {
		t.Fatal(err)
	}
	request := fake.last.Load()
	if request.URL.Query().Get("api_key") != shortKey || request.Header.Get("Authorization") != "" {
		t.Errorf("API key: query %q, Authorization %q", request.URL.RawQuery, request.Header.Get("Authorization"))
	}

	const accessToken = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ4In0.c2lnbmF0dXJl"
	if _, err := fake.client(accessToken).Search(context.Background(), "access token"); err != nil {
		t.Fatal(err)
	}
	request = fake.last.Load()
	if request.Header.Get("Authorization") != "Bearer "+accessToken || request.URL.Query().Has("api_key") {
		t.Errorf("access token: query %q, Authorization %q", request.URL.RawQuery, request.Header.Get("Authorization"))
	}
}

const seriesAnswer = `{"id":95396,"name":"Severance","first_air_date":"2022-02-17","poster_path":"/severance.jpg",
  "backdrop_path":"/severance-wide.jpg",
  "overview":"Mark leads a team.","genres":[{"id":18,"name":" Drama "},{"id":9648,"name":"Mystery"},{"id":18,"name":"Drama"},{"id":1,"name":""}],
  "original_language":"en","origin_country":["US"],
  "next_episode_to_air":{"season_number":3,"episode_number":1,"air_date":"2027-01-17","name":"Hello, Ms. Cobel"},
  "vote_average":8.385,"vote_count":3182,
  "external_ids":{"imdb_id":"tt11280740","tvdb_id":371980},
  "videos":{"results":[{"site":"YouTube","type":"Trailer","key":"xEQP4VVuyrY","official":true,"published_at":"2022-01-18T14:00:00.000Z"}]},
  "seasons":[
    {"season_number":0,"episode_count":4},
    {"season_number":2,"episode_count":10},
    {"season_number":1,"episode_count":9},
    {"season_number":3,"episode_count":0},
    {"season_number":4,"episode_count":8}]}`

func TestDetailsOfASeries(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/tv/95396": seriesAnswer})
	client := fake.client(shortKey)

	details, err := client.Details(context.Background(), MediaTV, 95396)
	if err != nil {
		t.Fatal(err)
	}
	want := &Details{
		Title: Title{ID: 95396, Media: MediaTV, Name: "Severance", Year: "2022",
			Poster: "https://image.tmdb.org/t/p/w342/severance.jpg", Backdrop: "https://image.tmdb.org/t/p/w780/severance-wide.jpg",
			Overview: "Mark leads a team."},
		Link: "https://www.themoviedb.org/tv/95396",
		// By name, each once.
		Genres: []string{"Drama", "Mystery"},
		// Specials aren't counted, and the list stops before season 3, whose length isn't known.
		Episodes:    []int{9, 10},
		NextEpisode: &Airing{Season: 3, Episode: 1, Date: "2027-01-17"},
		Score:       8.4,
		IMDb:        "https://www.imdb.com/title/tt11280740/",
		Trailer:     "https://www.youtube.com/watch?v=xEQP4VVuyrY",
	}
	if !reflect.DeepEqual(details, want) {
		t.Errorf("details =\n%+v\nwant\n%+v", details, want)
	}
	// Its ids elsewhere and its videos come with it: one request, not three.
	if sent := fake.last.Load().URL.Query(); sent.Get("append_to_response") != "external_ids,videos" {
		t.Errorf("request parameters = %v", sent)
	}

	// What one request gets can't be changed for the next, which comes from memory.
	details.Genres[0] = "changed"
	details.Episodes[0] = 99
	details.NextEpisode.Season = 99
	again, _ := client.Details(context.Background(), MediaTV, 95396)
	if again.Genres[0] != "Drama" || again.Episodes[0] != 9 || again.NextEpisode.Season != 3 {
		t.Errorf("the remembered answer was changed: %+v", again)
	}
	if requests := fake.requests.Load(); requests != 1 {
		t.Errorf("TMDB was asked %d times, want once", requests)
	}
}

func TestDetailsOfAMovieAndOfAnime(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{
		"/movie/693134": `{"id":693134,"title":"Dune: Part Two","release_date":"2024-02-27","genres":[{"id":878,"name":"Science Fiction"}]}`,
		"/tv/209867": `{"id":209867,"name":"Frieren","first_air_date":"2023-09-29","genres":[{"id":16,"name":"Animation"},{"id":10759,"name":"Action & Adventure"}],
			"original_language":"ja","seasons":[{"season_number":1,"episode_count":28}]}`,
		// Animated, but not Japanese.
		"/tv/60625": `{"id":60625,"name":"Rick and Morty","genres":[{"id":16,"name":"Animation"}],"original_language":"en","origin_country":["US"]}`,
		// Japanese by where it's from, whatever language TMDB files it under.
		"/movie/372058": `{"id":372058,"title":"Your Name.","genres":[{"id":16,"name":"Animation"}],"original_language":"en","origin_country":["JP"]}`,
	})
	client := fake.client(shortKey)

	movie, err := client.Details(context.Background(), MediaMovie, 693134)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(movie.Genres, []string{"Science Fiction"}) || movie.Link != "https://www.themoviedb.org/movie/693134" || movie.Year != "2024" ||
		movie.Episodes == nil || len(movie.Episodes) != 0 || movie.NextEpisode != nil {
		t.Errorf("movie = %+v", movie)
	}

	anime, err := client.Details(context.Background(), MediaTV, 209867)
	if err != nil {
		t.Fatal(err)
	}
	// Anime comes first, before what TMDB itself calls it.
	if !reflect.DeepEqual(anime.Genres, []string{GenreAnime, "Animation", "Action & Adventure"}) || !reflect.DeepEqual(anime.Episodes, []int{28}) {
		t.Errorf("anime = %+v", anime)
	}

	cartoon, _ := client.Details(context.Background(), MediaTV, 60625)
	if !reflect.DeepEqual(cartoon.Genres, []string{"Animation"}) {
		t.Errorf("a cartoon that isn't Japanese: genres = %v", cartoon.Genres)
	}
	animeFilm, _ := client.Details(context.Background(), MediaMovie, 372058)
	if !reflect.DeepEqual(animeFilm.Genres, []string{GenreAnime, "Animation"}) {
		t.Errorf("an anime film: genres = %v", animeFilm.Genres)
	}
}

func TestDetailsWithoutGenresHaveAnEmptyList(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/tv/1": `{"id":1,"name":"Untagged"}`})
	details, err := fake.client(shortKey).Details(context.Background(), MediaTV, 1)
	if err != nil || details.Genres == nil || len(details.Genres) != 0 {
		t.Errorf("genres = %#v, err = %v; want an empty, non-nil list", details.Genres, err)
	}
}

func TestNextEpisodeIsOnlyOneThatCountsAndHasADay(t *testing.T) {
	answers := map[string]string{}
	for id, next := range map[int]string{
		1: `{"season_number":2,"episode_number":6,"air_date":"2026-12-12"}`, // mid-season
		2: `null`,
		3: `{"season_number":0,"episode_number":3,"air_date":"2026-12-24"}`, // a special
		4: `{"season_number":3,"episode_number":1,"air_date":null}`,         // announced, no day yet
		5: `{"season_number":3,"episode_number":1,"air_date":"next spring"}`,
		6: `{"season_number":3,"episode_number":0,"air_date":"2027-01-17"}`,
	} {
		answers["/tv/"+strconv.Itoa(id)] = `{"id":` + strconv.Itoa(id) + `,"name":"Show","next_episode_to_air":` + next + `}`
	}
	client := newFakeTMDB(t, answers).client(shortKey)

	running, err := client.Details(context.Background(), MediaTV, 1)
	if err != nil || !reflect.DeepEqual(running.NextEpisode, &Airing{Season: 2, Episode: 6, Date: "2026-12-12"}) {
		t.Errorf("next episode = %+v, err = %v", running.NextEpisode, err)
	}
	for id := 2; id <= 6; id++ {
		details, err := client.Details(context.Background(), MediaTV, id)
		if err != nil || details.NextEpisode != nil {
			t.Errorf("title %d: next episode = %+v, err = %v; want none", id, details.NextEpisode, err)
		}
	}
}

// detailsOf is what the client makes of a movie TMDB describes with these fields.
func detailsOf(t *testing.T, fields string) *Details {
	t.Helper()
	fake := newFakeTMDB(t, map[string]string{"/movie/1": `{"id":1,"title":"Movie",` + fields + `}`})
	details, err := fake.client(shortKey).Details(context.Background(), MediaMovie, 1)
	if err != nil {
		t.Fatal(err)
	}
	return details
}

func TestScoreNeedsEnoughVotes(t *testing.T) {
	for fields, want := range map[string]float64{
		`"vote_average":8.1,"vote_count":9110`:  8.1,
		`"vote_average":7.96,"vote_count":10`:   8,
		`"vote_average":10,"vote_count":9`:      0, // a handful of fans
		`"vote_average":0,"vote_count":0`:       0,
		`"vote_average":null,"vote_count":null`: 0,
	} {
		if score := detailsOf(t, fields).Score; score != want {
			t.Errorf("%s: score = %v, want %v", fields, score, want)
		}
	}
}

func TestIMDbPageIsOnlyMadeFromAnIMDbID(t *testing.T) {
	if page := detailsOf(t, `"external_ids":{"imdb_id":"tt15239678"}`).IMDb; page != "https://www.imdb.com/title/tt15239678/" {
		t.Errorf("page = %q", page)
	}
	for _, id := range []string{`null`, `""`, `"15239678"`, `"nm0000001"`, `"tt1523/../../x"`, `"tt15239678?x=1"`} {
		if page := detailsOf(t, `"external_ids":{"imdb_id":`+id+`}`).IMDb; page != "" {
			t.Errorf("id %s: page = %q, want none", id, page)
		}
	}
}

func TestTrailerIsTheFirstOfficialOne(t *testing.T) {
	const (
		seasonTwo  = `{"site":"YouTube","type":"Trailer","key":"seasonTwo00","official":true,"published_at":"2025-01-01T00:00:00.000Z"}`
		seasonOne  = `{"site":"YouTube","type":"Trailer","key":"seasonOne00","official":true,"published_at":"2022-01-01T00:00:00.000Z"}`
		fanMade    = `{"site":"YouTube","type":"Trailer","key":"fanMade0000","official":false,"published_at":"2021-01-01T00:00:00.000Z"}`
		teaser     = `{"site":"YouTube","type":"Teaser","key":"teaser00000","official":true,"published_at":"2020-01-01T00:00:00.000Z"}`
		elsewhere  = `{"site":"Vimeo","type":"Trailer","key":"123456789","official":true,"published_at":"2020-01-01T00:00:00.000Z"}`
		notAnID    = `{"site":"YouTube","type":"Trailer","key":"x&list=evil","official":true,"published_at":"2020-01-01T00:00:00.000Z"}`
		youTubeURL = "https://www.youtube.com/watch?v="
	)
	for _, testCase := range []struct {
		videos []string
		want   string
	}{
		{[]string{seasonTwo, fanMade, seasonOne, teaser}, youTubeURL + "seasonOne00"},
		{[]string{teaser, fanMade}, youTubeURL + "fanMade0000"},
		{[]string{teaser, elsewhere, notAnID}, ""},
		{nil, ""},
	} {
		fields := `"videos":{"results":[` + strings.Join(testCase.videos, ",") + `]}`
		if trailer := detailsOf(t, fields).Trailer; trailer != testCase.want {
			t.Errorf("%s: trailer = %q, want %q", fields, trailer, testCase.want)
		}
	}
}

func TestDetailsRefusesAnythingButTheTwoCatalogues(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/person/1": `{"id":1}`, "/tv/1": `{"id":1}`})
	for _, media := range []string{"person", "", "tv/../person", "TV"} {
		if _, err := fake.client(shortKey).Details(context.Background(), media, 1); !errors.Is(err, ErrNotFound) {
			t.Errorf("media %q: err = %v, want ErrNotFound", media, err)
		}
	}
	if requests := fake.requests.Load(); requests != 0 {
		t.Errorf("TMDB was asked %d times, want never", requests)
	}
}

func TestAnswersAreRememberedForAWhile(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[]}`})
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	client := newClient(shortKey, func() time.Time { return now })
	client.apiBase = fake.server.URL
	client.cache.limit = 2

	search := func(query string) {
		t.Helper()
		if _, err := client.Search(context.Background(), query); err != nil {
			t.Fatal(err)
		}
	}
	expectRequests := func(want int32) {
		t.Helper()
		if got := fake.requests.Load(); got != want {
			t.Fatalf("TMDB was asked %d times, want %d", got, want)
		}
	}

	search("dune")
	search("Dune") // the same search, whatever its case
	expectRequests(1)

	now = now.Add(cacheLifetime - time.Minute)
	search("dune")
	expectRequests(1)

	now = now.Add(2 * time.Minute)
	search("dune")
	expectRequests(2)

	// Never more answers than the limit: the oldest one makes room.
	now = now.Add(time.Minute)
	search("heat")
	search("lost")
	expectRequests(4)
	search("heat")
	search("lost")
	expectRequests(4)
	search("dune")
	expectRequests(5)
	if kept := len(client.cache.questions); kept != 2 {
		t.Errorf("%d answers kept, limit is 2", kept)
	}
}

func TestThatATitleIsMissingIsRememberedForLess(t *testing.T) {
	fake := newFakeTMDB(t, nil)
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	client := newClient(shortKey, func() time.Time { return now })
	client.apiBase = fake.server.URL
	for _, step := range []struct {
		after    time.Duration
		requests int32
	}{{0, 1}, {notFoundLifetime - time.Minute, 1}, {2 * time.Minute, 2}} {
		now = now.Add(step.after)
		if _, err := client.Details(context.Background(), MediaTV, 1); !errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v", err)
		}
		if got := fake.requests.Load(); got != step.requests {
			t.Errorf("after %v: asked %d times, want %d", step.after, got, step.requests)
		}
	}
}

func TestManyWhoAskTheSameAreOneRequest(t *testing.T) {
	var requests atomic.Int32
	arrived, answer := make(chan struct{}, 1), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		arrived <- struct{}{}
		<-answer
		_, _ = writer.Write([]byte(`{"id":7,"name":"Show"}`))
	}))
	defer server.Close()
	client := New(shortKey)
	client.apiBase = server.URL

	// The first one to ask gives up; the others still get the answer.
	impatient, giveUp := context.WithCancel(context.Background())
	gaveUp := make(chan error)
	go func() {
		_, err := client.Details(impatient, MediaTV, 7)
		gaveUp <- err
	}()
	<-arrived
	results := make(chan error)
	for range 5 {
		go func() {
			details, err := client.Details(context.Background(), MediaTV, 7)
			if err == nil && details.Name != "Show" {
				err = errors.New("got " + details.Name)
			}
			results <- err
		}()
	}
	giveUp()
	if err := <-gaveUp; !errors.Is(err, context.Canceled) {
		t.Errorf("the one who gave up: %v", err)
	}
	close(answer)
	for range 5 {
		if err := <-results; err != nil {
			t.Error(err)
		}
	}
	if got := requests.Load(); got != 1 {
		t.Errorf("TMDB was asked %d times, want once", got)
	}
}

func TestOnlyAFewRequestsAtOnce(t *testing.T) {
	var running, most atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		now := running.Add(1)
		defer running.Add(-1)
		for seen := most.Load(); now > seen && !most.CompareAndSwap(seen, now); seen = most.Load() {
		}
		time.Sleep(5 * time.Millisecond)
		_, _ = writer.Write([]byte(`{"results":[]}`))
	}))
	defer server.Close()
	client := New(shortKey)
	client.apiBase = server.URL
	results := make(chan error)
	for number := range 40 {
		go func() {
			_, err := client.Search(context.Background(), "show "+strconv.Itoa(number))
			results <- err
		}()
	}
	for range 40 {
		if err := <-results; err != nil {
			t.Error(err)
		}
	}
	if most.Load() > maxRequestsAtOnce {
		t.Errorf("%d requests at once, want at most %d", most.Load(), maxRequestsAtOnce)
	}
}

func TestTMDBIsLeftAloneForAMomentAfterItFailed(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		writer.Header().Set("Retry-After", "20")
		writer.WriteHeader(http.StatusTooManyRequests)
	}))
	client := newClient(shortKey, func() time.Time { return now })
	client.apiBase = server.URL
	search := func() error {
		_, err := client.Search(context.Background(), "dune")
		return err
	}

	// Too many requests: not before it said so.
	for _, step := range []struct {
		after    time.Duration
		requests int32
	}{{0, 1}, {19 * time.Second, 1}, {2 * time.Second, 2}} {
		now = now.Add(step.after)
		if err := search(); !errors.Is(err, ErrBusy) {
			t.Fatalf("err = %v, want ErrBusy", err)
		}
		if got := requests.Load(); got != step.requests {
			t.Errorf("after %v: asked %d times, want %d", step.after, got, step.requests)
		}
	}

	// Not there at all: the first one finds out why, the others don't wait for it.
	server.Close()
	now = now.Add(time.Minute)
	if err := search(); err == nil || errors.Is(err, ErrUnreachable) || errors.Is(err, ErrBusy) {
		t.Errorf("the first failure = %v, want what went wrong", err)
	}
	if err := search(); !errors.Is(err, ErrUnreachable) {
		t.Errorf("right after it = %v, want ErrUnreachable", err)
	}
	now = now.Add(unreachablePause + time.Second)
	if err := search(); err == nil || errors.Is(err, ErrUnreachable) {
		t.Errorf("after the pause = %v, want another try", err)
	}
}

func TestOnlyTheTitleAskedForIsTaken(t *testing.T) {
	// The watchlist drops a picture that an answer doesn't have.
	for _, answer := range []string{`{}`, `{"id":8,"name":"Another"}`} {
		fake := newFakeTMDB(t, map[string]string{"/tv/7": answer})
		if details, err := fake.client(shortKey).Details(context.Background(), MediaTV, 7); err == nil {
			t.Errorf("%s was taken for title 7: %+v", answer, details)
		}
	}
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[{"media_type":"tv","name":"No id"},{"id":5,"media_type":"movie","title":" "},{"id":6,"media_type":"movie","title":"Heat"}]}`})
	titles, err := fake.client(shortKey).Search(context.Background(), "heat")
	if err != nil || len(titles) != 1 || titles[0].ID != 6 {
		t.Errorf("found %+v, %v; want only Heat", titles, err)
	}
}

func TestFailuresAreNamedAndNotRemembered(t *testing.T) {
	var status, requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		writer.WriteHeader(int(status.Load()))
		_, _ = writer.Write([]byte(`{"results":[]}`))
	}))
	defer server.Close()
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	client := newClient(shortKey, func() time.Time { return now })
	client.apiBase = server.URL

	cases := []struct {
		status int
		want   error
	}{
		{http.StatusUnauthorized, ErrKeyRefused},
		{http.StatusForbidden, ErrKeyRefused},
		{http.StatusNotFound, ErrNotFound},
		{http.StatusTooManyRequests, ErrBusy},
	}
	for _, testCase := range cases {
		status.Store(int32(testCase.status))
		now = now.Add(notFoundLifetime)
		if _, err := client.Search(context.Background(), "dune"); !errors.Is(err, testCase.want) {
			t.Errorf("status %d: err = %v, want %v", testCase.status, err, testCase.want)
		}
	}
	status.Store(http.StatusInternalServerError)
	now = now.Add(notFoundLifetime)
	if _, err := client.Search(context.Background(), "dune"); err == nil || strings.Contains(err.Error(), shortKey) {
		t.Errorf("status 500: err = %v", err)
	}

	// Once TMDB answers again, so does the search.
	status.Store(http.StatusOK)
	if _, err := client.Search(context.Background(), "dune"); err != nil {
		t.Errorf("after the failures: %v", err)
	}
	if got := requests.Load(); got != int32(len(cases))+2 {
		t.Errorf("TMDB was asked %d times, want %d", got, len(cases)+2)
	}
}

func TestErrorsNeverCarryTheKey(t *testing.T) {
	// A server that's gone: the request fails before any answer.
	server := httptest.NewServer(http.NotFoundHandler())
	server.Close()
	client := New(shortKey)
	client.apiBase = server.URL

	_, err := client.Search(context.Background(), "dune")
	if err == nil {
		t.Fatal("want an error from an unreachable server")
	}
	if strings.Contains(err.Error(), shortKey) || strings.Contains(err.Error(), "api_key") {
		t.Errorf("error holds the key or the request's address: %v", err)
	}

	// An answer that isn't JSON.
	garbled := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		_, _ = writer.Write([]byte("<html>maintenance</html>"))
	}))
	defer garbled.Close()
	client = New(shortKey) // the other one leaves TMDB alone for now
	client.apiBase = garbled.URL
	if _, err := client.Search(context.Background(), "dune"); err == nil || strings.Contains(err.Error(), shortKey) {
		t.Errorf("garbled answer: err = %v", err)
	}
}

func TestRedirectsAreNotFollowed(t *testing.T) {
	var elsewhereRequests atomic.Int32
	elsewhere := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		elsewhereRequests.Add(1)
		_, _ = writer.Write([]byte(`{"results":[]}`))
	}))
	defer elsewhere.Close()
	redirecting := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		http.Redirect(writer, request, elsewhere.URL+"/?"+request.URL.RawQuery, http.StatusFound)
	}))
	defer redirecting.Close()

	client := New(shortKey)
	client.apiBase = redirecting.URL
	if _, err := client.Search(context.Background(), "dune"); err == nil {
		t.Error("want an error for a redirect")
	}
	if got := elsewhereRequests.Load(); got != 0 {
		t.Errorf("the redirect was followed %d times", got)
	}
}

func TestCancelledRequestStops(t *testing.T) {
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[]}`})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := fake.client(shortKey).Search(ctx, "dune"); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want context.Canceled", err)
	}
}

func TestShortened(t *testing.T) {
	if got := shortened("short", 10); got != "short" {
		t.Errorf("shortened(short) = %q", got)
	}
	if got := shortened("žltý kôň úpel", 6); got != "žltý…" {
		t.Errorf("shortened = %q, want %q", got, "žltý…")
	}
}

func TestOverviewIsShortened(t *testing.T) {
	long := strings.Repeat("word ", 200)
	fake := newFakeTMDB(t, map[string]string{"/search/multi": `{"results":[{"id":1,"media_type":"movie","title":"Long","overview":"` + long + `"}]}`})
	titles, err := fake.client(shortKey).Search(context.Background(), "long")
	if err != nil || len(titles) != 1 {
		t.Fatalf("titles = %v, err = %v", titles, err)
	}
	if length := len([]rune(titles[0].Overview)); length > maxOverviewChars || !strings.HasSuffix(titles[0].Overview, "…") {
		t.Errorf("overview is %d characters: %q", length, titles[0].Overview)
	}
}
