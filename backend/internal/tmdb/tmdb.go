// Package tmdb looks movies, series and anime up on TMDB (themoviedb.org) for
// .watchlist files: a search by name, and one title's details (its pictures
// and genres, its episodes per season, the next episode to air, its score, its
// IMDb page and its trailer).
//
// It only ever calls TMDB's API, with the server's own key, and never follows
// a redirect elsewhere; what a user types goes into the request as a query
// value, never into its address. Answers are kept in memory for a few hours,
// so browsing the same titles doesn't ask TMDB again; only a few requests are on
// their way at once, and while TMDB can't be reached it's left alone for a moment.
package tmdb

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	defaultAPIBase = "https://api.themoviedb.org/3"
	posterBase     = "https://image.tmdb.org/t/p/w342"
	backdropBase   = "https://image.tmdb.org/t/p/w780"
	pageBase       = "https://www.themoviedb.org"
	imdbBase       = "https://www.imdb.com/title/"
	youTubeBase    = "https://www.youtube.com/watch?v="

	// Titles and descriptions come back in this language.
	language = "en-US"

	requestTimeout   = 10 * time.Second
	maxResponseBytes = 4 << 20

	cacheLifetime    = 6 * time.Hour
	notFoundLifetime = time.Hour // that there is no such title: it may be added
	cacheLimit       = 500       // answers kept at most

	maxRequestsAtOnce = 8

	// How long TMDB isn't asked after it couldn't be reached, and at most after
	// it said how long to wait.
	unreachablePause = 30 * time.Second
	longestPause     = time.Minute

	maxOverviewChars = 300

	// A score fewer people than this gave says nothing yet.
	minScoreVotes = 10
)

// TMDB's two catalogues: an id only means something together with one of them.
const (
	MediaTV    = "tv"
	MediaMovie = "movie"
)

// GenreAnime is the one genre the lookup adds to TMDB's own: Japanese
// animation, which TMDB lists as "Animation" like any cartoon.
const GenreAnime = "Anime"

var (
	// ErrNotFound: TMDB has no such title.
	ErrNotFound = errors.New("tmdb: no such title")
	// ErrKeyRefused: TMDB didn't accept the server's API key.
	ErrKeyRefused = errors.New("tmdb: the API key was refused")
	// ErrBusy: TMDB is turning requests away for now (too many at once).
	ErrBusy = errors.New("tmdb: too many requests")
	// ErrUnreachable: TMDB couldn't be reached a moment ago, and wasn't asked again
	// yet. (What went wrong is in the error of the request that found out.)
	ErrUnreachable = errors.New("tmdb: not reachable")
)

// Title is a movie, series or anime as a search lists it.
type Title struct {
	ID       int    `json:"id"`
	Media    string `json:"media"` // MediaTV or MediaMovie
	Name     string `json:"title"`
	Year     string `json:"year"`     // "" when TMDB has no date
	Poster   string `json:"poster"`   // address of the cover image, "" when it has none
	Backdrop string `json:"backdrop"` // address of a wide picture of it, "" when it has none
	Overview string `json:"overview"`
}

// Airing is an episode and the day it airs.
type Airing struct {
	Season  int    `json:"season"`
	Episode int    `json:"episode"`
	Date    string `json:"date"` // YYYY-MM-DD
}

// Details is one title with what a watchlist entry is filled in from.
type Details struct {
	Title
	Link        string   `json:"link"`        // its page on TMDB
	Genres      []string `json:"genres"`      // by name; GenreAnime first for Japanese animation
	Episodes    []int    `json:"episodes"`    // per season, specials left out; empty for movies
	NextEpisode *Airing  `json:"nextEpisode"` // the next one to air; nil when none is announced (always for movies)
	Score       float64  `json:"score"`       // TMDB's users' score out of 10, to one decimal; 0 when too few gave one
	IMDb        string   `json:"imdb"`        // address of its page on IMDb, "" when not known
	Trailer     string   `json:"trailer"`     // address of its trailer on YouTube, "" when it has none
}

// Client asks TMDB. Make one with New.
type Client struct {
	key        string
	apiBase    string
	httpClient *http.Client
	cache      *answerCache
	slots      chan struct{} // one taken per request on its way
	now        func() time.Time

	pauseMutex sync.Mutex
	pausedTill time.Time
	pauseError error // what anyone asking until then is told
}

// New returns a client that uses key: TMDB's "API Key" or its "API Read
// Access Token" (the long one), whichever was copied.
func New(key string) *Client {
	return newClient(key, time.Now)
}

func newClient(key string, now func() time.Time) *Client {
	return &Client{
		key:     strings.TrimSpace(key),
		apiBase: defaultAPIBase,
		httpClient: &http.Client{
			Timeout: requestTimeout,
			// The key goes to TMDB's API and nowhere a redirect might point.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		cache: newAnswerCache(cacheLimit, now),
		slots: make(chan struct{}, maxRequestsAtOnce),
		now:   now,
	}
}

// Search lists the movies and series matching query, best match first.
func (client *Client) Search(ctx context.Context, query string) ([]Title, error) {
	titles, err := remembered(ctx, client.cache, "search\n"+strings.ToLower(query), func(ctx context.Context) ([]Title, error) {
		var page struct {
			Results []catalogueEntry `json:"results"`
		}
		parameters := url.Values{"query": {query}, "include_adult": {"false"}, "page": {"1"}}
		if err := client.fetch(ctx, "/search/multi", parameters, &page); err != nil {
			return nil, err
		}
		titles := []Title{}
		for _, entry := range page.Results {
			// The search also finds people.
			if entry.MediaType != MediaTV && entry.MediaType != MediaMovie {
				continue
			}
			// Without an id or a name there is nothing to add.
			if title := entry.title(entry.MediaType); title.ID > 0 && title.Name != "" {
				titles = append(titles, title)
			}
		}
		return titles, nil
	})
	return slices.Clone(titles), err
}

// Details returns one title.
func (client *Client) Details(ctx context.Context, media string, id int) (*Details, error) {
	if media != MediaTV && media != MediaMovie {
		return nil, ErrNotFound
	}
	answer, err := remembered(ctx, client.cache, "details\n"+media+"\n"+strconv.Itoa(id), func(ctx context.Context) (*Details, error) {
		var entry catalogueEntry
		// Its ids elsewhere and its videos come with the same request.
		parameters := url.Values{"append_to_response": {"external_ids,videos"}}
		if err := client.fetch(ctx, "/"+media+"/"+strconv.Itoa(id), parameters, &entry); err != nil {
			return nil, err
		}
		// A list takes over what's answered: nothing is better than something else.
		if entry.ID != id {
			return nil, fmt.Errorf("tmdb: asked for title %d, got %d", id, entry.ID)
		}
		return entry.details(media), nil
	})
	if err != nil {
		return nil, err
	}
	// A copy: what's remembered is shared with every other request for this title.
	details := *answer
	details.Genres = slices.Clone(answer.Genres)
	details.Episodes = slices.Clone(answer.Episodes)
	if answer.NextEpisode != nil {
		next := *answer.NextEpisode
		details.NextEpisode = &next
	}
	return &details, nil
}

// ── What TMDB sends ─────────────────────────────────────────────────────────

// catalogueEntry is a movie or series as TMDB describes it, in a search result
// or on its own. Movies have a title and a release date, series a name and a
// first air date; genres, seasons, the next episode, the score, the ids
// elsewhere and the videos only come with the title itself.
type catalogueEntry struct {
	ID               int      `json:"id"`
	MediaType        string   `json:"media_type"` // search results only
	Title            string   `json:"title"`
	Name             string   `json:"name"`
	ReleaseDate      string   `json:"release_date"`
	FirstAirDate     string   `json:"first_air_date"`
	PosterPath       string   `json:"poster_path"`
	BackdropPath     string   `json:"backdrop_path"`
	Overview         string   `json:"overview"`
	OriginalLanguage string   `json:"original_language"`
	OriginCountry    []string `json:"origin_country"`
	Genres           []struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	} `json:"genres"`
	Seasons []struct {
		Number       int `json:"season_number"`
		EpisodeCount int `json:"episode_count"`
	} `json:"seasons"`
	NextEpisodeToAir *struct {
		Season  int    `json:"season_number"`
		Episode int    `json:"episode_number"`
		AirDate string `json:"air_date"`
	} `json:"next_episode_to_air"`
	VoteAverage float64 `json:"vote_average"`
	VoteCount   int     `json:"vote_count"`
	ExternalIDs struct {
		IMDb string `json:"imdb_id"`
	} `json:"external_ids"`
	Videos struct {
		Results []video `json:"results"`
	} `json:"videos"`
}

type video struct {
	Site      string `json:"site"`
	Kind      string `json:"type"`
	Key       string `json:"key"`
	Official  bool   `json:"official"`
	Published string `json:"published_at"` // "2021-12-01T17:00:00.000Z"
}

const animationGenreID = 16

// An image is named by a file name; anything else TMDB might send isn't made into an address.
var imagePathPattern = regexp.MustCompile(`^/[A-Za-z0-9_.-]+$`)

func (entry *catalogueEntry) title(media string) Title {
	name, date := entry.Title, entry.ReleaseDate
	if media == MediaTV {
		name, date = entry.Name, entry.FirstAirDate
	}
	title := Title{
		ID:       entry.ID,
		Media:    media,
		Name:     strings.TrimSpace(name),
		Year:     yearOf(date),
		Overview: shortened(strings.TrimSpace(entry.Overview), maxOverviewChars),
	}
	if imagePathPattern.MatchString(entry.PosterPath) {
		title.Poster = posterBase + entry.PosterPath
	}
	if imagePathPattern.MatchString(entry.BackdropPath) {
		title.Backdrop = backdropBase + entry.BackdropPath
	}
	return title
}

// genres: TMDB's genres by name, each once, with GenreAnime first for
// Japanese animation.
func (entry *catalogueEntry) genres() []string {
	genres := []string{}
	animated := false
	for _, genre := range entry.Genres {
		animated = animated || genre.ID == animationGenreID
		if name := strings.TrimSpace(genre.Name); name != "" && !slices.Contains(genres, name) {
			genres = append(genres, name)
		}
	}
	japanese := entry.OriginalLanguage == "ja" || slices.Contains(entry.OriginCountry, "JP")
	if animated && japanese {
		genres = append([]string{GenreAnime}, genres...)
	}
	return genres
}

var airDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// nextEpisode: the next episode to air, when TMDB names one with a day.
// Specials (season 0) aren't counted anywhere, so one coming up isn't news.
func (entry *catalogueEntry) nextEpisode() *Airing {
	next := entry.NextEpisodeToAir
	if next == nil || next.Season < 1 || next.Episode < 1 || !airDatePattern.MatchString(next.AirDate) {
		return nil
	}
	return &Airing{Season: next.Season, Episode: next.Episode, Date: next.AirDate}
}

// Ids are only made into addresses when they look like what they should be.
var (
	imdbIDPattern     = regexp.MustCompile(`^tt\d{5,12}$`)
	youTubeKeyPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{6,20}$`)
)

func (entry *catalogueEntry) score() float64 {
	if entry.VoteCount < minScoreVotes {
		return 0
	}
	return math.Round(entry.VoteAverage*10) / 10
}

func (entry *catalogueEntry) imdbPage() string {
	if !imdbIDPattern.MatchString(entry.ExternalIDs.IMDb) {
		return ""
	}
	return imdbBase + entry.ExternalIDs.IMDb + "/"
}

// trailer: the first trailer that came out, an official one if there is any. A
// series gets one for every season, and the later ones give the earlier away.
func (entry *catalogueEntry) trailer() string {
	var trailers []video
	for _, candidate := range entry.Videos.Results {
		if candidate.Site == "YouTube" && candidate.Kind == "Trailer" && youTubeKeyPattern.MatchString(candidate.Key) {
			trailers = append(trailers, candidate)
		}
	}
	if len(trailers) == 0 {
		return ""
	}
	first := slices.MinFunc(trailers, func(one, other video) int {
		if one.Official != other.Official {
			if one.Official {
				return -1
			}
			return 1
		}
		return strings.Compare(one.Published, other.Published)
	})
	return youTubeBase + first.Key
}

func (entry *catalogueEntry) details(media string) *Details {
	return &Details{
		Title:       entry.title(media),
		Link:        pageBase + "/" + media + "/" + strconv.Itoa(entry.ID),
		Genres:      entry.genres(),
		Episodes:    entry.episodesPerSeason(),
		NextEpisode: entry.nextEpisode(),
		Score:       entry.score(),
		IMDb:        entry.imdbPage(),
		Trailer:     entry.trailer(),
	}
}

// episodesPerSeason lists how many episodes seasons 1, 2, 3… have. Specials
// (season 0) are left out, and the list stops before the first season TMDB
// has no count for, so that position n-1 is always season n.
func (entry *catalogueEntry) episodesPerSeason() []int {
	countOf := map[int]int{}
	for _, season := range entry.Seasons {
		countOf[season.Number] = season.EpisodeCount
	}
	episodes := []int{}
	for number := 1; countOf[number] > 0; number++ {
		episodes = append(episodes, countOf[number])
	}
	return episodes
}

// yearOf returns the year of a YYYY-MM-DD date, "" when there's none.
func yearOf(date string) string {
	if len(date) < 4 {
		return ""
	}
	if _, err := strconv.Atoi(date[:4]); err != nil {
		return ""
	}
	return date[:4]
}

// shortened cuts text to at most limit characters, ending it with "…".
func shortened(text string, limit int) string {
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return strings.TrimSpace(string([]rune(text)[:limit-1])) + "…"
}

// ── Asking ──────────────────────────────────────────────────────────────────

// usesBearerToken: the long "API Read Access Token" is a signed token in three
// dot-separated parts and goes in a header; the short "API Key" is a request
// parameter.
func usesBearerToken(key string) bool {
	return strings.Count(key, ".") == 2
}

// fetch gets path from TMDB's API and decodes the answer into result — once one
// of the slots is free, and not at all during a pause.
func (client *Client) fetch(ctx context.Context, path string, parameters url.Values, result any) error {
	select {
	case client.slots <- struct{}{}:
		defer func() { <-client.slots }()
	case <-time.After(requestTimeout):
		return ErrBusy
	}
	if err := client.paused(); err != nil {
		return err
	}
	query := url.Values{"language": {language}}
	for name, values := range parameters {
		query[name] = values
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, client.apiBase+path, nil)
	if err != nil {
		return fmt.Errorf("tmdb: %w", err)
	}
	if usesBearerToken(client.key) {
		request.Header.Set("Authorization", "Bearer "+client.key)
	} else {
		query.Set("api_key", client.key)
	}
	request.URL.RawQuery = query.Encode()
	request.Header.Set("Accept", "application/json")

	response, err := client.httpClient.Do(request)
	if err != nil {
		client.pause(unreachablePause, ErrUnreachable)
		return fmt.Errorf("tmdb: %w", withoutAddress(err))
	}
	defer response.Body.Close()

	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return ErrNotFound
	case http.StatusUnauthorized, http.StatusForbidden:
		return ErrKeyRefused
	case http.StatusTooManyRequests:
		seconds, _ := strconv.Atoi(response.Header.Get("Retry-After"))
		client.pause(min(max(time.Duration(seconds)*time.Second, time.Second), longestPause), ErrBusy)
		return ErrBusy
	default:
		return fmt.Errorf("tmdb: answered %d", response.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, maxResponseBytes)).Decode(result); err != nil {
		return fmt.Errorf("tmdb: unreadable answer: %w", err)
	}
	return nil
}

// pause has nobody ask TMDB for that long: they are told err at once.
func (client *Client) pause(length time.Duration, err error) {
	client.pauseMutex.Lock()
	defer client.pauseMutex.Unlock()
	client.pausedTill, client.pauseError = client.now().Add(length), err
}

func (client *Client) paused() error {
	client.pauseMutex.Lock()
	defer client.pauseMutex.Unlock()
	if client.now().Before(client.pausedTill) {
		return client.pauseError
	}
	return nil
}

// withoutAddress drops the request's address from a failed request's error:
// it holds the API key, and errors end up in logs.
func withoutAddress(err error) error {
	var requestError *url.Error
	if errors.As(err, &requestError) {
		return requestError.Err
	}
	return err
}

// ── Remembering answers ─────────────────────────────────────────────────────

// answerCache keeps answers for a while, and what is being asked right now, so
// that the same question is asked once however many want to know.
type answerCache struct {
	mutex     sync.Mutex
	questions map[string]*question
	limit     int
	now       func() time.Time
}

type question struct {
	answered chan struct{} // closed once the rest is set
	value    any
	err      error
	expires  time.Time // zero until it's answered
}

func newAnswerCache(limit int, now func() time.Time) *answerCache {
	return &answerCache{questions: map[string]*question{}, limit: limit, now: now}
}

// ask returns the question kept for key, or a new one that load answers.
func (cache *answerCache) ask(key string, load func() (any, error)) *question {
	cache.mutex.Lock()
	defer cache.mutex.Unlock()
	if known, found := cache.questions[key]; found && (known.expires.IsZero() || cache.now().Before(known.expires)) {
		return known
	}
	asked := &question{answered: make(chan struct{})}
	delete(cache.questions, key)
	cache.makeRoom()
	cache.questions[key] = asked
	go func() {
		value, err := load()
		cache.mutex.Lock()
		defer cache.mutex.Unlock()
		asked.value, asked.err = value, err
		switch {
		case err == nil:
			asked.expires = cache.now().Add(cacheLifetime)
		case errors.Is(err, ErrNotFound):
			asked.expires = cache.now().Add(notFoundLifetime)
		default: // worth asking again
			delete(cache.questions, key)
		}
		close(asked.answered)
	}()
	return asked
}

// makeRoom drops the answers that expire first while there are too many.
func (cache *answerCache) makeRoom() {
	for len(cache.questions) >= cache.limit {
		oldestKey, oldest := "", time.Time{}
		for key, kept := range cache.questions {
			if !kept.expires.IsZero() && (oldestKey == "" || kept.expires.Before(oldest)) {
				oldestKey, oldest = key, kept.expires
			}
		}
		if oldestKey == "" {
			return // none is answered yet
		}
		delete(cache.questions, oldestKey)
	}
}

// remembered returns the answer kept for key, or has load ask for it. Nobody
// waits longer than ctx lasts; the asking itself goes on, for whoever else
// wants to know and for the next time.
func remembered[Answer any](ctx context.Context, cache *answerCache, key string, load func(ctx context.Context) (Answer, error)) (Answer, error) {
	var none Answer
	if err := ctx.Err(); err != nil {
		return none, err
	}
	asked := cache.ask(key, func() (any, error) { return load(context.WithoutCancel(ctx)) })
	select {
	case <-asked.answered:
	case <-ctx.Done():
		return none, ctx.Err()
	}
	if asked.err != nil {
		return none, asked.err
	}
	return asked.value.(Answer), nil
}
