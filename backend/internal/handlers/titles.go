package handlers

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"files/internal/tmdb"

	"github.com/gin-gonic/gin"
)

// TitleLookup finds movies, series and anime for .watchlist files
// (*tmdb.Client; tests use their own).
type TitleLookup interface {
	Search(ctx context.Context, query string) ([]tmdb.Title, error)
	Details(ctx context.Context, media string, id int) (*tmdb.Details, error)
}

// TitlesHandler answers the title lookup of .watchlist files. The lookup is
// optional (it needs TMDB_API_KEY): without one, Status says so and the
// editor has titles typed by hand.
type TitlesHandler struct {
	lookup TitleLookup // nil when the server has no key
}

func NewTitlesHandler(lookup TitleLookup) *TitlesHandler {
	return &TitlesHandler{lookup: lookup}
}

// The longest name worth searching for.
const maxTitleQueryChars = 100

// GET /api/v1/titles/status
func (h *TitlesHandler) Status(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"available": h.lookup != nil})
}

// GET /api/v1/titles/search?q=
func (h *TitlesHandler) Search(c *gin.Context) {
	if !h.available(c) {
		return
	}
	query := strings.TrimSpace(c.Query("q"))
	if query == "" || utf8.RuneCountInString(query) > maxTitleQueryChars {
		c.JSON(http.StatusBadRequest, gin.H{"error": "a name of up to 100 characters is required"})
		return
	}
	titles, err := h.lookup.Search(c.Request.Context(), query)
	if err != nil {
		respondLookupError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"results": titles})
}

// GET /api/v1/titles/details?media=tv|movie&id=
func (h *TitlesHandler) Details(c *gin.Context) {
	if !h.available(c) {
		return
	}
	media := c.Query("media")
	id, err := strconv.Atoi(c.Query("id"))
	if (media != tmdb.MediaTV && media != tmdb.MediaMovie) || err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "media (tv or movie) and a title id are required"})
		return
	}
	details, err := h.lookup.Details(c.Request.Context(), media, id)
	if err != nil {
		respondLookupError(c, err)
		return
	}
	c.JSON(http.StatusOK, details)
}

// available answers 503 and returns false when the server has no lookup.
func (h *TitlesHandler) available(c *gin.Context) bool {
	if h.lookup == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "title lookup isn't set up on this server"})
		return false
	}
	return true
}

// respondLookupError answers a failed lookup in words for the user; what went
// wrong on the server's side (its key, the connection) goes to the log.
func respondLookupError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, tmdb.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "TMDB has no such title"})
	case errors.Is(err, tmdb.ErrBusy):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "too many lookups right now — try again in a moment"})
	case errors.Is(err, context.Canceled):
		// The browser stopped waiting (a newer search replaced this one).
		c.Status(499)
	case errors.Is(err, tmdb.ErrKeyRefused):
		log.Printf("title lookup: %v (check TMDB_API_KEY)", err)
		c.JSON(http.StatusBadGateway, gin.H{"error": "TMDB doesn't accept this server's API key"})
	default:
		// While it stays unreachable, the first failure in the log is enough.
		if !errors.Is(err, tmdb.ErrUnreachable) {
			log.Printf("title lookup: %v", err)
		}
		c.JSON(http.StatusBadGateway, gin.H{"error": "the title lookup (TMDB) couldn't be reached"})
	}
}
