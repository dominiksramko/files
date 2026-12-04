package handlers

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"files/internal/middleware"
	"files/internal/sessions"
	"files/internal/testutil"
	"files/internal/userfs"

	"github.com/gin-gonic/gin"
)

const megabyte = 1 << 20

// serveLimited is serve for a user whose folder may take limit bytes.
func serveLimited(handler gin.HandlerFunc, root string, limit int64, request *http.Request) *httptest.ResponseRecorder {
	return serveWith(handler, root, request, func(c *gin.Context) { c.Set("storageLimit", limit) })
}

// noise is content that doesn't get smaller when it's compressed.
func noise(size int) string {
	content := make([]byte, size)
	rand.NewChaCha8([32]byte{1}).Read(content)
	return string(content)
}

// contentsOf lists everything in a folder, hidden leftovers included, with the
// files' sizes.
func contentsOf(t *testing.T, root string) string {
	t.Helper()
	var found strings.Builder
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		size := ""
		if info, err := entry.Info(); err == nil && !entry.IsDir() {
			size = strconv.FormatInt(info.Size(), 10)
		}
		found.WriteString(strings.TrimPrefix(path, root) + " " + size + "\n")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return found.String()
}

// Everything that can make a folder grow is refused as a whole when it doesn't fit,
// and leaves the folder as it was; with room for it, it works.
func TestWhatDoesNotFitChangesNothing(t *testing.T) {
	files, archives := NewFileOpsHandler(), NewArchiveHandler()
	for name, test := range map[string]struct {
		tool    string // needed for it
		handler gin.HandlerFunc
		request func(t *testing.T, root string) *http.Request
	}{
		"upload": {handler: files.Upload, request: func(t *testing.T, _ string) *http.Request {
			return uploadRequest(t, "new folder", "", [][2]string{{"small.txt", "small"}, {"large.bin", noise(2 * megabyte)}})
		}},
		"upload replacing a file": {handler: files.Upload, request: func(t *testing.T, _ string) *http.Request {
			return uploadRequest(t, "", "replace", [][2]string{{"notes.txt", noise(2 * megabyte)}})
		}},
		"upload of unknown length": {handler: files.Upload, request: func(t *testing.T, _ string) *http.Request {
			request := uploadRequest(t, "", "replace", [][2]string{{"notes.txt", noise(2 * megabyte)}})
			request.ContentLength = -1
			return request
		}},
		"copy": {handler: files.Copy, request: func(t *testing.T, _ string) *http.Request {
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"paths": []string{"notes.txt", "album"}, "dest": "docs"})
		}},
		"zip with little in it that unpacks to a lot": {handler: archives.Extract, request: func(t *testing.T, root string) *http.Request {
			writeTestZip(t, filepath.Join(root, "bomb.zip"), map[string]string{"a.txt": "a", "zeros.bin": strings.Repeat("0", 8*megabyte)})
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"path": "bomb.zip"})
		}},
		"archive unpacked by a tool": {tool: "7z", handler: archives.Extract, request: func(t *testing.T, root string) *http.Request {
			source := filepath.Join(t.TempDir(), "zeros.bin")
			if err := os.WriteFile(source, make([]byte, 8*megabyte), 0o644); err != nil {
				t.Fatal(err)
			}
			if out, err := exec.Command("7z", "a", filepath.Join(root, "bomb.7z"), source).CombinedOutput(); err != nil {
				t.Fatalf("%v: %s", err, out)
			}
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"path": "bomb.7z"})
		}},
		"zip": {handler: archives.Compress, request: func(t *testing.T, root string) *http.Request {
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"paths": []string{"album"}, "dest": "notes.txt", "format": "zip", "conflict_mode": "replace"})
		}},
		"tar.gz": {handler: archives.Compress, request: func(t *testing.T, root string) *http.Request {
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"paths": []string{"album"}, "dest": "notes.txt", "format": "tar.gz", "conflict_mode": "replace"})
		}},
		"7z": {tool: "7z", handler: archives.Compress, request: func(t *testing.T, root string) *http.Request {
			return jsonRequest(t, http.MethodPost, "/", map[string]any{"paths": []string{"album"}, "dest": "notes.txt", "format": "7z", "conflict_mode": "replace"})
		}},
		"saving a lot of text": {handler: NewFilesHandler(nil, "").WriteContent, request: func(*testing.T, string) *http.Request {
			return writeContentRequest("notes.txt", strings.Repeat("a", 2*megabyte), "")
		}},
	} {
		t.Run(name, func(t *testing.T) {
			if test.tool != "" {
				if _, err := exec.LookPath(test.tool); err != nil {
					t.Skip(test.tool + " not installed")
				}
			}
			annRoot, annaRoot := newUserFolders(t)
			writeFiles(t, annRoot, map[string]string{"album/photo.jpg": noise(2 * megabyte)})
			request := test.request(t, annRoot)
			before := contentsOf(t, annRoot)

			response := serveLimited(test.handler, annRoot, 3*megabyte, request)
			assertStatus(t, response, http.StatusInsufficientStorage)
			if !strings.Contains(response.Body.String(), "over your limit of 3.0 MB") {
				t.Errorf("answered %s", response.Body)
			}
			if after := contentsOf(t, annRoot); after != before {
				t.Errorf("the folder changed from\n%s\nto\n%s", before, after)
			}
			assertUnchanged(t, annRoot, annaRoot)

			assertStatus(t, serveLimited(test.handler, annRoot, 20*megabyte, test.request(t, annRoot)), http.StatusOK)
		})
	}
}

// A folder may take more than its limit: the limit was set later, or files came
// from elsewhere. All of it stays, and what adds nothing (much) goes on.
func TestAFolderOverItsLimitCanStillBeUsed(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	writeFiles(t, annRoot, map[string]string{"film.mkv": noise(2 * megabyte)})
	files, limit := NewFileOpsHandler(), int64(megabyte)
	send := func(handler gin.HandlerFunc, body any) *httptest.ResponseRecorder {
		t.Helper()
		return serveLimited(handler, annRoot, limit, jsonRequest(t, http.MethodPost, "/", body))
	}

	assertStatus(t, serveLimited(files.Upload, annRoot, limit, uploadRequest(t, "", "", [][2]string{{"new.txt", "new"}})), http.StatusInsufficientStorage)

	assertStatus(t, send(files.Move, map[string]any{"paths": []string{"film.mkv"}, "dest": "docs"}), http.StatusOK)
	assertStatus(t, send(files.Rename, map[string]any{"path": "docs/film.mkv", "name": "movie.mkv"}), http.StatusOK)
	assertStatus(t, send(files.Mkdir, map[string]any{"path": "lists"}), http.StatusOK)
	assertStatus(t, send(files.Create, map[string]any{"path": "lists/new.todo"}), http.StatusOK)
	assertStatus(t, serveLimited(NewFilesHandler(nil, "").WriteContent, annRoot, limit, writeContentRequest("lists/new.todo", "- [ ] make room", "")), http.StatusOK)
	assertFileContent(t, filepath.Join(annRoot, "lists/new.todo"), "- [ ] make room")

	// Room made by deleting counts at once.
	assertStatus(t, send(files.Delete, map[string]any{"paths": []string{"docs/movie.mkv"}}), http.StatusOK)
	assertStatus(t, serveLimited(files.Upload, annRoot, limit, uploadRequest(t, "", "", [][2]string{{"new.txt", "new"}})), http.StatusOK)
}

// Uploads running at the same time share what is left: each alone would fit.
func TestSimultaneousUploadsShareTheRoom(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	const count = 8
	answers := make([]int, count)
	var uploads sync.WaitGroup
	for i := range count {
		request := uploadRequest(t, "", "", [][2]string{{strconv.Itoa(i) + ".bin", noise(megabyte)}})
		uploads.Go(func() {
			answers[i] = serveLimited(NewFileOpsHandler().Upload, annRoot, 3*megabyte, request).Code
		})
	}
	uploads.Wait()
	saved, _ := filepath.Glob(filepath.Join(annRoot, "*.bin"))
	if len(saved) > 2 {
		t.Errorf("%d MB are in a folder for 3 MB, with other files in it (%v)", len(saved), answers)
	}
	if hidden, _ := filepath.Glob(filepath.Join(annRoot, ".~*")); len(hidden) > 0 {
		t.Errorf("left %v", hidden)
	}
}

func TestTakingAScreenshotNeedsRoom(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	annRoot, _ := newUserFolders(t)
	if out, err := exec.Command("ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x36:rate=5", "-pix_fmt", "yuv420p", filepath.Join(annRoot, "film.mp4")).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	fsys, err := userfs.Open(annRoot)
	if err != nil {
		t.Fatal(err)
	}
	defer fsys.Close()
	used := (&storageRoom{fsys: fsys, size: &folderSize{}}).measured()
	for limit, want := range map[int64]int{used + 10: http.StatusInsufficientStorage, used + megabyte: http.StatusOK} {
		response := serveLimited(NewScreenshotHandler().Take, annRoot, limit, jsonRequest(t, http.MethodPost, "/", map[string]any{"path": "film.mp4", "timestamp": 0}))
		assertStatus(t, response, want)
	}
	if pictures, _ := filepath.Glob(filepath.Join(annRoot, "*.png")); len(pictures) != 1 {
		t.Errorf("pictures: %v", pictures)
	}
}

func TestRoom(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	ask := func(limit int64, size string) int {
		request := httptest.NewRequest(http.MethodGet, "/?size="+size, nil)
		return serveLimited(NewFileOpsHandler().Room, annRoot, limit, request).Code
	}
	const largest = "9223372036854775807"
	for _, test := range []struct {
		limit int64
		size  string
		want  int
	}{
		{0, largest, http.StatusOK}, // no limit
		{megabyte, "1000", http.StatusOK},
		{megabyte, "1048576", http.StatusInsufficientStorage}, // there are files already
		{megabyte, largest, http.StatusInsufficientStorage},
		{megabyte, "-5", http.StatusBadRequest},
		{megabyte, "", http.StatusBadRequest},
	} {
		if got := ask(test.limit, test.size); got != test.want {
			t.Errorf("limit %d, size %q: %d, want %d", test.limit, test.size, got, test.want)
		}
	}
}

func TestDiskSpaceOfAUserWithALimit(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	writeFiles(t, annRoot, map[string]string{"photo.jpg": noise(megabyte)})
	show := func(limit int64) (disk struct {
		Total, Free, Used int64
		Pct               float64
	}) {
		response := serveLimited(NewSystemHandler("test").DiskSpace, annRoot, limit, httptest.NewRequest(http.MethodGet, "/", nil))
		assertStatus(t, response, http.StatusOK)
		return decodeResponse[struct {
			Total, Free, Used int64
			Pct               float64
		}](t, response)
	}
	if disk := show(4 * megabyte); disk.Total != 4*megabyte || disk.Used < megabyte || disk.Used > 2*megabyte || disk.Free != disk.Total-disk.Used {
		t.Errorf("under the limit: %+v", disk)
	}
	if disk := show(megabyte / 2); disk.Free != 0 || disk.Pct < 200 {
		t.Errorf("over the limit: %+v", disk)
	}
}

func TestStorageLimitOfAUser(t *testing.T) {
	db := testutil.OpenDB(t)
	testutil.CreateUser(t, db, "boss", true, "")
	annID := testutil.CreateUser(t, db, "ann", false, t.TempDir())
	router := sessionRouter(db)
	boss, ann := login(t, router, "boss"), login(t, router, "ann")
	limitNow := func() int64 {
		t.Helper()
		return decodeResponse[struct {
			StorageLimit int64 `json:"storage_limit"`
		}](t, call(t, router, http.MethodGet, "/me", ann, nil)).StorageLimit
	}
	update := func(token string, body map[string]any) int {
		return call(t, router, http.MethodPut, "/users/"+strconv.FormatInt(annID, 10), token, body).Code
	}

	if limit := limitNow(); limit != 0 {
		t.Errorf("a user starts with a limit of %d, want none", limit)
	}
	if code := update(boss, map[string]any{"storage_limit": 5 * megabyte}); code != http.StatusOK || limitNow() != 5*megabyte {
		t.Errorf("setting a limit: %d, limit %d", code, limitNow())
	}
	// It holds for their session at once.
	router.GET("/room", middleware.Auth(sessions.NewStore(db)), NewFileOpsHandler().Room)
	for size, want := range map[string]int{"1": http.StatusOK, "5242881": http.StatusInsufficientStorage} {
		assertStatus(t, call(t, router, http.MethodGet, "/room?size="+size, ann, nil), want)
	}
	// Other changes leave it, and nobody sets their own or one below nothing.
	if code := update(boss, map[string]any{"display_name": "Ann"}); code != http.StatusOK || limitNow() != 5*megabyte {
		t.Errorf("changing the name: %d, limit %d", code, limitNow())
	}
	if code := update(ann, map[string]any{"storage_limit": 0}); code != http.StatusForbidden || limitNow() != 5*megabyte {
		t.Errorf("ann changing it: %d, limit %d", code, limitNow())
	}
	if code := update(boss, map[string]any{"storage_limit": -1}); code != http.StatusBadRequest || limitNow() != 5*megabyte {
		t.Errorf("below nothing: %d, limit %d", code, limitNow())
	}
	if code := update(boss, map[string]any{"storage_limit": 0}); code != http.StatusOK || limitNow() != 0 {
		t.Errorf("lifting it: %d, limit %d", code, limitNow())
	}

	response := call(t, router, http.MethodPost, "/users", boss, map[string]any{"username": "cat", "password": "long enough", "root_dir": t.TempDir(), "storage_limit": megabyte})
	assertStatus(t, response, http.StatusCreated)
	var saved int64
	if err := db.QueryRow(`SELECT storage_limit FROM users WHERE username = 'cat'`).Scan(&saved); err != nil || saved != megabyte {
		t.Errorf("a new user's limit = %d, %v", saved, err)
	}
}

// What a tool writes by itself is followed while it runs, not only once it's done.
func TestWritingStopsWhenTheRoomIsUsedUp(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	fsys, err := userfs.Open(annRoot)
	if err != nil {
		t.Fatal(err)
	}
	defer fsys.Close()
	room := &storageRoom{fsys: fsys, limit: megabyte, size: &folderSize{}}
	written := 0
	err = keepingSpaceFree(fsys, "docs", room, func(ctx context.Context) error {
		file, err := os.Create(filepath.Join(annRoot, "docs/growing.bin"))
		if err != nil {
			return err
		}
		defer file.Close()
		for ctx.Err() == nil && written < 100*megabyte {
			count, err := io.WriteString(file, strings.Repeat("a", megabyte/4))
			if written += count; err != nil {
				return err
			}
			time.Sleep(5 * time.Millisecond)
		}
		return ctx.Err()
	})
	if !errors.As(err, &storageFullError{}) || written >= 100*megabyte {
		t.Errorf("stopped after %d bytes with %v", written, err)
	}
}
