package handlers

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"files/internal/userfs"

	"github.com/ulikunitz/xz"
)

// A crafted .tar.zst that made the decoder crash in a goroutine of its own, where
// nothing catches it (GO-2026-6865): the whole server ended.
func TestACraftedZstdArchiveIsOnlyBroken(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	content := slices.Concat(
		[]byte{0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x38, 0x74, 0x06, 0x00, 0x42, 0xb8, 0x32, 0x0d, 0x1a, 0x00, 0x00, 0x00, 0x90, 0xaf, 0xfa, 0xff, 0x03, 0x00, 0x80, 0xff, 0x7f},
		bytes.Repeat([]byte{0xa5, 0x94, 0x52, 0x4a, 0x29}, 37),
		[]byte{0xa5, 0x94, 0x12, 0x00, 0xad, 0x56, 0x03, 0xee, 0xff, 0xdf, 0xb3, 0x1a, 0x1c, 0x1a, 0x00, 0xe0, 0xff, 0x1f, 0x0f, 0xb1, 0x9c, 0x5a, 0xcf, 0x4d, 0xe4, 0x1d, 0x7b, 0xab, 0x99, 0x5e, 0x01, 0x51, 0xa4, 0x73, 0xd8, 0xb1, 0xf3, 0x39, 0x4b, 0x67, 0xf6, 0xab, 0x1a, 0xab, 0x1a, 0xab, 0x1a},
		bytes.Repeat([]byte{0x8c, 0x31, 0xc6, 0x18, 0x63}, 1365), []byte{0x8c, 0x31},
		bytes.Repeat([]byte{0x63, 0x8c, 0x31, 0xc6, 0x18}, 1365), []byte{0x63, 0x2c},
		bytes.Repeat([]byte{0x31, 0xc6, 0x18, 0x63, 0x8c}, 1365), []byte{0x31, 0x46},
		bytes.Repeat([]byte{0x31, 0xc6, 0x18, 0x63, 0x8c}, 1365), []byte{0x31, 0x06, 0x00},
	)
	if err := os.WriteFile(filepath.Join(annRoot, "crafted.tar.zst"), content, 0o644); err != nil {
		t.Fatal(err)
	}
	if entries, err := listTar(context.Background(), filepath.Join(annRoot, "crafted.tar.zst")); err == nil {
		t.Errorf("listed %v", entries)
	}
	response := serveJSON(t, NewArchiveHandler().Extract, annRoot, map[string]any{"path": "crafted.tar.zst"})
	assertStatus(t, response, http.StatusInternalServerError)
}

// An .xz says itself how much of what came before has to be kept in memory: up to
// 4 GB, for a file of a few hundred kilobytes.
func TestAnXzArchiveDoesNotDecideHowMuchMemoryItTakes(t *testing.T) {
	var file bytes.Buffer
	writer, err := xz.NewWriter(&file)
	if err != nil {
		t.Fatal(err)
	}
	const size = 300 << 20
	tw := tar.NewWriter(writer)
	tw.WriteHeader(&tar.Header{Name: "zeros", Mode: 0o644, Size: size, Typeflag: tar.TypeReg})
	zeros := make([]byte, 1<<20)
	for range size >> 20 {
		tw.Write(zeros)
	}
	tw.Close()
	writer.Close()

	// The block's header, after the stream's 12 bytes: its length in fours, less
	// one; somewhere in it the LZMA2 filter (0x21, one byte of properties) with the
	// size of its dictionary; at the end its checksum.
	content := file.Bytes()
	header := content[12 : 12+(int(content[12])+1)*4]
	filter := bytes.Index(header, []byte{0x21, 0x01})
	if filter == -1 {
		t.Fatal("no LZMA2 filter in the header")
	}
	header[filter+2] = 39 // 3 GB
	binary.LittleEndian.PutUint32(header[len(header)-4:], crc32.ChecksumIEEE(header[:len(header)-4]))
	path := filepath.Join(t.TempDir(), "zeros.tar.xz")
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}

	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	_, err = listArchive(context.Background(), path, "")
	runtime.ReadMemStats(&after)
	if !errors.Is(err, errArchiveTooLarge) {
		t.Errorf("err = %v, want errArchiveTooLarge", err)
	}
	if allocated := after.TotalAlloc - before.TotalAlloc; allocated > 20<<20 {
		t.Errorf("refusing it took %d MB", allocated>>20)
	}
}

func TestAListingHasLimits(t *testing.T) {
	full := archiveListing{entries: make([]ArchiveEntry, maxListedEntries-1)}
	if err := full.add(ArchiveEntry{Name: "the last one"}); err != nil {
		t.Errorf("the last one that fits: %v", err)
	}
	if err := full.add(ArchiveEntry{Name: "one more"}); !errors.Is(err, errArchiveTooLarge) {
		t.Errorf("one more: %v", err)
	}
	var longNames archiveListing
	if err := longNames.add(ArchiveEntry{Name: strings.Repeat("x", maxListedNames+1)}); !errors.Is(err, errArchiveTooLarge) {
		t.Errorf("too long a name: %v", err)
	}
}

// fakeTool puts a script called name in front of the real tool.
func fakeTool(t *testing.T, name, script string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
}

// The list of an archive with millions of empty files is gigabytes long.
func TestAToolThatListsWithoutEndIsStopped(t *testing.T) {
	fakeTool(t, "7z", `echo ----------; exec yes "Path = `+strings.Repeat("x", 4000)+`
"`)
	start := time.Now()
	_, err := list7z(context.Background(), "archive.7z", "")
	if !errors.Is(err, errArchiveTooLarge) {
		t.Errorf("err = %v, want errArchiveTooLarge", err)
	}
	if took := time.Since(start); took > 10*time.Second {
		t.Errorf("took %v", took)
	}
}

func TestAToolSaysWhenItNeedsAPassword(t *testing.T) {
	fakeTool(t, "7z", `echo "Cannot open encrypted archive. Wrong password?" >&2; exit 2`)
	if _, err := list7z(context.Background(), "archive.7z", ""); !errors.Is(err, errPasswordRequired) {
		t.Errorf("listing: %v", err)
	}
	if err := extract7z(context.Background(), "archive.7z", t.TempDir(), ""); !errors.Is(err, errPasswordRequired) {
		t.Errorf("extracting: %v", err)
	}
	fakeTool(t, "7z", `echo "Is not archive" >&2; exit 2`)
	if _, err := list7z(context.Background(), "archive.7z", ""); err == nil || errors.Is(err, errPasswordRequired) {
		t.Errorf("a broken archive: %v", err)
	}
}

// Everything that goes through an archive ends when nobody waits for it, or the
// disk is nearly full.
func TestArchivesAreLeftWhenTheContextEnds(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	fsys, err := userfs.Open(annRoot)
	if err != nil {
		t.Fatal(err)
	}
	defer fsys.Close()
	zipPath, tarPath := filepath.Join(annRoot, "a.zip"), filepath.Join(annRoot, "a.tar")
	writeTestZip(t, zipPath, map[string]string{"a.txt": "a"})
	writeCompressedTar(t, tarPath, map[string]string{"a.txt": "a"}, func(out io.Writer) io.WriteCloser { return plainWriter{out} })
	fakeTool(t, "7z", "exec sleep 60")
	fakeTool(t, "unrar", "exec sleep 60")

	ctx, cancel := context.WithCancelCause(context.Background())
	time.AfterFunc(100*time.Millisecond, func() { cancel(errDiskNearlyFull) })
	start := time.Now()
	for name, work := range map[string]func() error{
		"7z":         func() error { return extract7z(ctx, "a.7z", annRoot, "") },
		"unrar":      func() error { return extractUnrar(ctx, "a.rar", annRoot, "") },
		"7z listing": func() error { _, err := list7z(ctx, "a.7z", ""); return err },
	} {
		if err := work(); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if took := time.Since(start); took > 10*time.Second {
		t.Errorf("stopping the tools took %v", took)
	}
	for name, work := range map[string]func() error{
		"zip":         func() error { return extractZip(ctx, fsys, zipPath, "out") },
		"tar":         func() error { return extractTar(ctx, fsys, tarPath, "out") },
		"tar listing": func() error { _, err := listTar(ctx, tarPath); return err },
	} {
		if err := work(); !errors.Is(err, errDiskNearlyFull) {
			t.Errorf("%s: %v, want why it ended", name, err)
		}
	}
	assertMissing(t, filepath.Join(annRoot, "out"))
}

type plainWriter struct{ io.Writer }

func (plainWriter) Close() error { return nil }

// diskWith has every disk report that space, changing with each look at it.
func diskWith(t *testing.T, look func(looked int) diskSpace) {
	t.Helper()
	real := diskSpaceAt
	looked := 0
	diskSpaceAt = func(string) (diskSpace, error) {
		looked++
		return look(looked), nil
	}
	t.Cleanup(func() { diskSpaceAt = real })
}

func TestNearlyFull(t *testing.T) {
	const gigabyte = 1 << 30
	for name, test := range map[string]struct {
		space diskSpace
		want  bool
	}{
		"plenty":                          {diskSpace{total: 100 * gigabyte, free: 50 * gigabyte, totalFiles: 1000, freeFiles: 900}, false},
		"more than a gigabyte of a lot":   {diskSpace{total: 4000 * gigabyte, free: 2 * gigabyte}, false},
		"less than a gigabyte of a lot":   {diskSpace{total: 4000 * gigabyte, free: gigabyte - 1}, true},
		"a tenth of a small one":          {diskSpace{total: gigabyte, free: gigabyte / 10}, false},
		"less than a twentieth of it":     {diskSpace{total: gigabyte, free: gigabyte / 21}, true},
		"hardly a file more":              {diskSpace{total: gigabyte, free: gigabyte, totalFiles: 1000, freeFiles: 49}, true},
		"files that aren't counted there": {diskSpace{total: gigabyte, free: gigabyte}, false},
	} {
		if got := test.space.nearlyFull(); got != test.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}

func TestWritingStopsBeforeTheDiskIsFull(t *testing.T) {
	enough, hardly := diskSpace{total: 100, free: 50}, diskSpace{total: 100, free: 1}
	diskWith(t, func(looked int) diskSpace {
		if looked < 3 {
			return enough
		}
		return hardly
	})
	annRoot, _ := newUserFolders(t)
	fsys, err := userfs.Open(annRoot)
	if err != nil {
		t.Fatal(err)
	}
	defer fsys.Close()
	err = keepingSpaceFree(fsys, "docs", nil, func(ctx context.Context) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(10 * time.Second):
			return nil
		}
	})
	if !errors.Is(err, errDiskNearlyFull) {
		t.Errorf("err = %v, want errDiskNearlyFull", err)
	}
	// Its own failure stays its own, and success a success.
	diskWith(t, func(int) diskSpace { return enough })
	own := errors.New("broken")
	for _, want := range []error{own, nil} {
		if err := keepingSpaceFree(fsys, "docs", nil, func(context.Context) error { return want }); err != want {
			t.Errorf("err = %v, want %v", err, want)
		}
	}
}

func TestExtractingOntoAFullDiskLeavesNothing(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	writeTestZip(t, filepath.Join(annRoot, "photos.zip"), map[string]string{"a.txt": "a", "b.txt": "b"})
	diskWith(t, func(int) diskSpace { return diskSpace{total: 100, free: 1} })
	response := serveJSON(t, NewArchiveHandler().Extract, annRoot, map[string]any{"path": "photos.zip"})
	assertStatus(t, response, http.StatusInsufficientStorage)
	if !strings.Contains(response.Body.String(), "not enough free space") {
		t.Errorf("answered %s", response.Body)
	}
	left, _ := filepath.Glob(filepath.Join(annRoot, "*"))
	hidden, _ := filepath.Glob(filepath.Join(annRoot, ".extract*"))
	if slices.Contains(left, filepath.Join(annRoot, "photos")) || len(hidden) > 0 {
		t.Errorf("left %v %v", left, hidden)
	}
}

func TestAnArchiveWithNothingInItIsAnEmptyList(t *testing.T) {
	annRoot, _ := newUserFolders(t)
	writeTestZip(t, filepath.Join(annRoot, "empty.zip"), nil)
	writeCompressedTar(t, filepath.Join(annRoot, "empty.tar"), nil, func(out io.Writer) io.WriteCloser { return plainWriter{out} })
	for _, archive := range []string{"empty.zip", "empty.tar"} {
		response := serve(NewArchiveHandler().Contents, annRoot, archiveContentsRequest(t, map[string]string{"path": archive}))
		assertStatus(t, response, http.StatusOK)
		if got := response.Body.String(); got != "[]" {
			t.Errorf("%s: %s", archive, got)
		}
	}
}
