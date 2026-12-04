package handlers

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"github.com/gin-gonic/gin"
)

type zipCheck struct {
	Readable        bool     `json:"readable"`
	Unreadable      []string `json:"unreadable"`
	UnreadableCount int      `json:"unreadable_count"`
}

// zipEntries: what a whole zip has in it, or nil for one that isn't whole.
func zipEntries(data []byte) []string {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil
	}
	names := []string{}
	for _, file := range archive.File {
		names = append(names, file.Name)
	}
	return names
}

// newAddons makes a folder in which the server can't read everything: a file, a folder
// it can't list, and one it can list but not enter.
func newAddons(t *testing.T) string {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("root may read everything")
	}
	annRoot, _ := newUserFolders(t)
	writeFiles(t, annRoot, map[string]string{
		"addons/a/closed.txt": "x", "addons/a/open.txt": "x", "addons/b/hidden/one.txt": "x",
		"addons/c/libs/one/a.lua": "x", "addons/c/libs/two/b.lua": "x", "addons/z/last.txt": "the last",
	})
	for name, mode := range map[string]os.FileMode{"addons/a/closed.txt": 0, "addons/b/hidden": 0, "addons/c/libs": 0o600} {
		path := filepath.Join(annRoot, name)
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.Chmod(path, 0o700) })
	}
	return annRoot
}

func TestCheckZip(t *testing.T) {
	annRoot := newAddons(t)
	check := func(paths ...string) zipCheck {
		t.Helper()
		response := serveJSON(t, NewFilesHandler(nil, "").CheckZip, annRoot, map[string]any{"paths": paths})
		assertStatus(t, response, http.StatusOK)
		return decodeResponse[zipCheck](t, response)
	}
	if got := check("docs", "notes.txt"); !got.Readable || got.UnreadableCount != 0 || len(got.Unreadable) != 0 {
		t.Errorf("all can be read: %+v", got)
	}
	got := check("addons")
	want := []string{"addons/a/closed.txt", "addons/b/hidden", "addons/c/libs"}
	if !got.Readable || !slices.Equal(got.Unreadable, want) || got.UnreadableCount != len(want) {
		t.Errorf("got %+v, want %q", got, want)
	}
	if got := check("addons/b/hidden/one.txt"); got.Readable || got.UnreadableCount != 1 {
		t.Errorf("nothing can be read: %+v", got)
	}

	handler := NewFilesHandler(nil, "").CheckZip
	assertStatus(t, serveJSON(t, handler, annRoot, map[string]any{"paths": []string{"gone"}}), http.StatusNotFound)
	assertStatus(t, serveJSON(t, handler, annRoot, map[string]any{"paths": []string{"../anna"}}), http.StatusBadRequest)
	assertStatus(t, serveJSON(t, handler, annRoot, map[string]any{"paths": []string{}}), http.StatusBadRequest)
}

// downloadZip asks for it as the app does, with a form, from a real server: what the
// browser gets, and whether it broke off.
func downloadZip(t *testing.T, root, request string) (*http.Response, []byte, error) {
	t.Helper()
	router := gin.New()
	router.POST("/zip", func(c *gin.Context) { c.Set("rootDir", root) }, CloseUserFS(), NewFilesHandler(nil, "").DownloadZip)
	server := httptest.NewServer(router)
	defer server.Close()
	response, err := http.PostForm(server.URL+"/zip", url.Values{"request": {request}})
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	return response, data, err
}

func TestDownloadZipAsAForm(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	writeFiles(t, annRoot, map[string]string{"docs/two\r\nlines.txt": "x"})
	response, data, err := downloadZip(t, annRoot, `{"paths": ["docs/two\r\nlines.txt", "docs/plan.md"]}`)
	if err != nil || response.StatusCode != http.StatusOK {
		t.Fatalf("%v, %v", response.Status, err)
	}
	if got := response.Header.Get("Content-Disposition"); got != "attachment; filename=docs.zip" {
		t.Errorf("Content-Disposition = %s", got)
	}
	if got := zipEntries(data); len(got) != 2 || got[1] != "plan.md" {
		t.Errorf("zip has %q", got)
	}
	if response, _, _ := downloadZip(t, annRoot, "not JSON"); response.StatusCode != http.StatusBadRequest {
		t.Errorf("a broken request: %s", response.Status)
	}
}

func TestDownloadZipLeavesOutOnlyWhenTold(t *testing.T) {
	annRoot := newAddons(t)
	_, data, err := downloadZip(t, annRoot, `{"paths": ["addons"], "leave_out_unreadable": true}`)
	if err != nil {
		t.Fatal(err)
	}
	entries := zipEntries(data)
	if !slices.Contains(entries, "addons/a/open.txt") || !slices.Contains(entries, "addons/z/last.txt") || slices.Contains(entries, "addons/a/closed.txt") {
		t.Errorf("zip has %q", entries)
	}
	// Otherwise it must not look complete, neither to the browser nor when it's opened.
	_, data, err = downloadZip(t, annRoot, `{"paths": ["addons"]}`)
	if err == nil {
		t.Error("the download ended as if it was complete")
	}
	if entries := zipEntries(data); entries != nil {
		t.Errorf("half a zip opens, with %q", entries)
	}
}

func TestZipLeavesOutWhatIsNoFile(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	if err := syscall.Mkfifo(filepath.Join(annRoot, "docs", "pipe"), 0o644); err != nil {
		t.Skip(err)
	}
	_, data, err := downloadZip(t, annRoot, `{"paths": ["docs"]}`) // reading the pipe would never end
	if entries := zipEntries(data); err != nil || !slices.Contains(entries, "docs/plan.md") || slices.Contains(entries, "docs/pipe") {
		t.Errorf("%v, zip has %q", err, entries)
	}
}

func TestZipName(t *testing.T) {
	for want, names := range map[string][]string{
		"Interface.zip": {"Games/Interface"},
		"photo.jpg.zip": {"photo.jpg"},
		"old.zip":       {"old.zip"},
		"Games.zip":     {"Games/a", "Games/b"},
		"download.zip":  {"a", "b"},
	} {
		if got := zipName(names); got != want {
			t.Errorf("zipName(%q) = %s, want %s", names, got, want)
		}
	}
	for _, names := range [][]string{{"."}, {"Games/a", "Music/b"}} {
		if got := zipName(names); got != "download.zip" {
			t.Errorf("zipName(%q) = %s", names, got)
		}
	}
	if strings.Contains(zipName([]string{"a/b"}), "/") {
		t.Error("a path in the name")
	}
}
