package handlers

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"compress/bzip2"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"files/internal/media"
	"files/internal/userfs"

	"github.com/gin-gonic/gin"
	// The standard library's API, decompressing about 30% faster: listing a
	// .tar.gz reads all of it, as the names are spread through the stream.
	"github.com/klauspost/compress/gzip"
	"github.com/klauspost/compress/zstd"
	"github.com/xi2/xz"
	"golang.org/x/text/encoding/charmap"
)

// POST /api/v1/files/compress
// Body: { paths, dest, format, password? }
// Supported formats: zip, tar, tar.gz, 7z
func (h *ArchiveHandler) Compress(c *gin.Context) {
	var req struct {
		Paths            []string `json:"paths" binding:"required"`
		Dest             string   `json:"dest" binding:"required"`
		Format           string   `json:"format" binding:"required"`
		Password         string   `json:"password"`
		ProtectFilenames bool     `json:"protect_filenames"`
		ConflictMode     string   `json:"conflict_mode"` // "error" (default) | "replace" | "rename"
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if len(req.Paths) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "paths required"})
		return
	}
	if req.ConflictMode == "" {
		req.ConflictMode = "error"
	}

	fsys, dest, ok := requestChildName(c, req.Dest)
	if !ok {
		return
	}
	inputs := make([]string, len(req.Paths))
	for i, rel := range req.Paths {
		if inputs[i], ok = requestName(c, rel); !ok {
			return
		}
	}
	switch req.Format {
	case "zip", "tar", "tar.gz", "7z":
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported format: " + req.Format})
		return
	}

	respondConflict := func() {
		c.JSON(http.StatusConflict, gin.H{"error": "conflict", "conflicts": []string{filepath.Base(dest)}})
	}
	if _, taken, _ := resolveDestConflict(fsys, dest, "error"); taken && req.ConflictMode == "error" {
		respondConflict()
		return
	}

	// Written in a folder of its own next to the destination and moved into place
	// when it's done: a failure leaves nothing behind, and what it was to replace as
	// it was.
	staging, err := createStagingFolder(fsys, filepath.Dir(dest), ".compress-tmp-")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer fsys.RemoveAll(staging)
	archive := filepath.Join(staging, "archive."+req.Format)
	err = keepingSpaceFree(fsys, staging, storageRoomOf(c, fsys), func(ctx context.Context) error {
		switch {
		case req.Format == "zip" && req.Password == "":
			return compressZip(ctx, fsys, inputs, archive)
		case req.Format == "tar":
			return compressTar(ctx, fsys, inputs, archive, false)
		case req.Format == "tar.gz":
			return compressTar(ctx, fsys, inputs, archive, true)
		default: // 7z, or zip with a password
			return compress7zFormat(ctx, fsys, inputs, archive, req.Format, req.Password, req.Format == "7z" && req.ProtectFilenames)
		}
	})
	if err != nil {
		respondWriteError(c, err)
		return
	}

	dest, taken, err := resolveDestConflict(fsys, dest, req.ConflictMode)
	if taken {
		respondConflict()
		return
	}
	if err == nil {
		err = fsys.Rename(archive, dest)
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "compressed", "dest": filepath.Base(dest)})
}

// --- Compress helpers ---

// compressEntry is one file or folder to be archived.
type compressEntry struct {
	name        string // in the user's folder
	archiveName string // path within the archive (slash-separated; folders end with /)
	info        os.FileInfo
}

// walkInputs calls fn for each input and, for folders, everything inside; a file comes
// opened, a folder without one. Symbolic links inside folders are archived as the file
// they point to. Left out are links to folders (which could loop), links that can't be
// followed (outside the user's folder, or broken), and what is neither a file nor a
// folder (reading a pipe would wait forever).
// What the server isn't allowed to read is an error, unless leaveOut is there to be
// told: then that is left out, too.
func walkInputs(fsys *userfs.FS, inputs []string, leaveOut func(name string), fn func(entry compressEntry, file *os.File) error) error {
	unreadable := func(name string, err error) error {
		if leaveOut == nil {
			return err
		}
		leaveOut(name)
		return nil
	}
	visit := func(entry compressEntry) error {
		if entry.info.IsDir() {
			return fn(entry, nil)
		}
		if !entry.info.Mode().IsRegular() {
			return nil
		}
		file, err := fsys.Open(entry.name)
		if err != nil {
			return unreadable(entry.name, err)
		}
		defer file.Close()
		return fn(entry, file)
	}
	for _, input := range inputs {
		info, err := fsys.Stat(input)
		if err != nil {
			if err := unreadable(input, err); err != nil {
				return err
			}
			continue
		}
		if !info.IsDir() {
			if err := visit(compressEntry{input, info.Name(), info}); err != nil {
				return err
			}
			continue
		}
		parent := filepath.Dir(input)
		if err := fsys.WalkDir(input, func(name string, entry fs.DirEntry, err error) error {
			if err != nil {
				return unreadable(name, err)
			}
			info, err := entry.Info()
			if errors.Is(err, fs.ErrNotExist) {
				return nil // deleted meanwhile
			}
			if err != nil {
				return unreadable(name, err)
			}
			if entry.Type()&fs.ModeSymlink != 0 {
				if info, err = fsys.Stat(name); err != nil || info.IsDir() {
					return nil
				}
			}
			archiveName, err := filepath.Rel(parent, name)
			if err != nil {
				return err
			}
			archiveName = filepath.ToSlash(archiveName)
			if info.IsDir() {
				archiveName += "/"
			}
			return visit(compressEntry{name, archiveName, info})
		}); err != nil {
			return err
		}
	}
	return nil
}

// writerUntil writes to out until ctx ends.
type writerUntil struct {
	ctx context.Context
	out io.Writer
}

func (until writerUntil) Write(content []byte) (int, error) {
	if until.ctx.Err() != nil {
		return 0, context.Cause(until.ctx)
	}
	return until.out.Write(content)
}

// --- Compress: ZIP (pure Go) ---

func compressZip(ctx context.Context, fsys *userfs.FS, inputs []string, dest string) error {
	f, err := fsys.Create(dest)
	if err != nil {
		return err
	}
	err = writeZip(fsys, inputs, nil, writerUntil{ctx, f})
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return err
}

// writeZip writes a zip of the inputs (and everything in folders among them) to out.
// leaveOut: see walkInputs. After an error the zip has no end, so that nothing takes it
// for a whole one.
func writeZip(fsys *userfs.FS, inputs []string, leaveOut func(name string), out io.Writer) error {
	zw := zip.NewWriter(out)
	err := walkInputs(fsys, inputs, leaveOut, func(e compressEntry, src *os.File) error {
		header, err := zip.FileInfoHeader(e.info)
		if err != nil {
			return err
		}
		header.Name = e.archiveName
		if e.info.IsDir() {
			_, err = zw.CreateHeader(header)
			return err
		}
		header.Method = zip.Deflate
		w, err := zw.CreateHeader(header)
		if err != nil {
			return err
		}
		_, err = io.Copy(w, src)
		return err
	})
	if err != nil {
		return err
	}
	return zw.Close()
}

// --- Compress: TAR / TAR.GZ (pure Go) ---

func compressTar(ctx context.Context, fsys *userfs.FS, inputs []string, dest string, gzipped bool) error {
	f, err := fsys.Create(dest)
	if err != nil {
		return err
	}
	err = writeTar(fsys, inputs, writerUntil{ctx, f}, gzipped)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return err
}

// writeTar writes a tar (gzipped if asked) of the inputs to out. Errors
// closing the tar and gzip streams are returned: that's where the last of
// the archive is written, and a full disk shows up there.
func writeTar(fsys *userfs.FS, inputs []string, out io.Writer, gzipped bool) error {
	var gz *gzip.Writer
	if gzipped {
		gz = gzip.NewWriter(out)
		out = gz
	}
	tw := tar.NewWriter(out)
	err := walkInputs(fsys, inputs, nil, func(e compressEntry, src *os.File) error {
		header, err := tar.FileInfoHeader(e.info, "")
		if err != nil {
			return err
		}
		header.Name = e.archiveName
		if err := tw.WriteHeader(header); err != nil {
			return err
		}
		if e.info.IsDir() {
			return nil
		}
		_, err = io.Copy(tw, src)
		return err
	})
	if closeErr := tw.Close(); err == nil {
		err = closeErr
	}
	if gz != nil {
		if closeErr := gz.Close(); err == nil {
			err = closeErr
		}
	}
	return err
}

// --- Compress: 7z / ZIP-with-password (CLI) ---

// compress7zFormat runs 7z on the inputs' real locations (checked to be in
// the user's folder), writing the archive to dest's real folder. -snl stores
// symbolic links as links rather than following them.
func compress7zFormat(ctx context.Context, fsys *userfs.FS, inputs []string, dest string, format string, password string, protectFilenames bool) error {
	realDir, err := fsys.RealPath(filepath.Dir(dest))
	if err != nil {
		return err
	}
	args := []string{"a", "-t" + format, "-snl"}
	if password != "" {
		args = append(args, "-p"+password)
		if protectFilenames {
			args = append(args, "-mhe=on")
		}
	}
	args = append(args, filepath.Join(realDir, filepath.Base(dest)))
	for _, input := range inputs {
		realInput, err := fsys.RealPath(input)
		if err != nil {
			return err
		}
		args = append(args, realInput)
	}

	var stderr headWriter
	cmd := media.Command(ctx, "7z", args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("7z failed: %s", strings.TrimSpace(stderr.String()))
	}
	return nil
}

type ArchiveHandler struct{}

func NewArchiveHandler() *ArchiveHandler {
	return &ArchiveHandler{}
}

type ArchiveEntry struct {
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	IsDir bool   `json:"is_dir"`
	// Encrypted: extracting it needs a password (its name can still be read).
	Encrypted bool `json:"encrypted,omitempty"`
}

// errPasswordRequired: the archive can't be read or extracted without a
// password, or not with the one given.
var errPasswordRequired = errors.New("archive is password protected")

// errArchiveTooLarge: opening the archive would take too much memory.
var errArchiveTooLarge = errors.New("this archive takes too much memory to open")

// A few kilobytes can unpack to gigabytes, and running out of memory ends the
// server. What an archive may have it keep:
const (
	// maxArchiveWindow: how far back its compression may refer to what came
	// before, which is all kept. xz uses 64 MB at its strongest, zstd 128 MB.
	maxArchiveWindow = 128 << 20
	// maxListedEntries and maxListedNames: the list of what's in it, and the
	// length of all names together.
	maxListedEntries = 500_000
	maxListedNames   = 64 << 20
	// maxToolMessages: what a tool says when it fails.
	maxToolMessages = 64 << 10
)

// archiveListing collects an archive's entries, as many as may be kept.
type archiveListing struct {
	entries   []ArchiveEntry
	nameBytes int
}

func (listing *archiveListing) add(entry ArchiveEntry) error {
	listing.nameBytes += len(entry.Name)
	if len(listing.entries) >= maxListedEntries || listing.nameBytes > maxListedNames {
		return errArchiveTooLarge
	}
	listing.entries = append(listing.entries, entry)
	return nil
}

// headWriter keeps the first maxToolMessages bytes written to it.
type headWriter struct{ bytes.Buffer }

func (head *headWriter) Write(content []byte) (int, error) {
	head.Buffer.Write(content[:min(len(content), maxToolMessages-head.Len())])
	return len(content), nil
}

// unpackedReader reads what comes out of an archive until ctx ends: going
// through a crafted one can take minutes, with nobody waiting for it any more.
type unpackedReader struct {
	ctx    context.Context
	reader io.Reader
}

func (unpacked unpackedReader) Read(buffer []byte) (int, error) {
	if unpacked.ctx.Err() != nil {
		return 0, context.Cause(unpacked.ctx)
	}
	count, err := unpacked.reader.Read(buffer)
	return count, unpackError(err)
}

// unpackError turns a decompressor's refusal to keep so much into errArchiveTooLarge.
func unpackError(err error) error {
	if errors.Is(err, xz.ErrMemlimit) || errors.Is(err, zstd.ErrWindowSizeExceeded) {
		return errArchiveTooLarge
	}
	return err
}

// mentionsPassword reports whether a tool's error output is about a missing or
// wrong password.
func mentionsPassword(output string) bool {
	text := strings.ToLower(output)
	return strings.Contains(text, "password") || strings.Contains(text, "encrypted")
}

// respondArchiveError answers a failed listing or extraction: a password
// problem as 400 with password_required, so the app asks for one; a lack of
// space as 507; anything else with status.
func respondArchiveError(c *gin.Context, status int, err error) {
	if errors.Is(err, errPasswordRequired) {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "password_required": true})
		return
	}
	if isOutOfSpace(err) {
		status = http.StatusInsufficientStorage
	}
	c.JSON(status, gin.H{"error": err.Error()})
}

// POST /api/v1/files/archive {path, password?}
// The password travels in the body: URLs end up in server and proxy logs.
func (h *ArchiveHandler) Contents(c *gin.Context) {
	var req struct {
		Path     string `json:"path" binding:"required"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	fsys, name, ok := requestFolderName(c, req.Path)
	if !ok {
		return
	}
	// Read from its real location, checked to be inside the folder.
	abs, err := fsys.RealPath(name)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "archive not found"})
		return
	}
	entries, err := listArchive(c.Request.Context(), abs, req.Password)
	if err != nil {
		respondArchiveError(c, http.StatusBadRequest, fmt.Errorf("cannot read archive: %w", err))
		return
	}
	if entries == nil {
		entries = []ArchiveEntry{} // an empty list, not null
	}
	c.JSON(http.StatusOK, entries)
}

// listArchive lists what's in the archive at path (its real location). What our
// own ZIP and TAR readers don't understand goes to 7z.
func listArchive(ctx context.Context, path, password string) ([]ArchiveEntry, error) {
	var entries []ArchiveEntry
	var err error
	switch ext := strings.ToLower(filepath.Ext(path)); {
	case ext == ".zip" && password == "":
		entries, err = listZip(path)
	case isTar(path) && password == "":
		entries, err = listTar(ctx, path)
	case ext == ".rar":
		return listUnrar(ctx, path, password)
	default:
		return list7z(ctx, path, password)
	}
	if err == nil || errors.Is(err, errArchiveTooLarge) || ctx.Err() != nil {
		return entries, err
	}
	return list7z(ctx, path, password)
}

// POST /api/v1/files/extract
// Body: { path, dest?, password?, conflict_mode? }
//
// Extracts next to the archive into a folder named after it (minus extension),
// preserving all internal paths — or, when the archive holds a single item,
// puts that item straight next to the archive. With dest, the contents go
// into that folder instead. Folders that already exist are merged into.
// conflict_mode defaults to "error": HTTP 409 listing the files that are
// already there, before anything is moved into place.
func (h *ArchiveHandler) Extract(c *gin.Context) {
	var req struct {
		Path         string `json:"path" binding:"required"`
		Dest         string `json:"dest"`
		Password     string `json:"password"`
		ConflictMode string `json:"conflict_mode"` // "error" (default) | "replace" | "rename"
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.ConflictMode == "" {
		req.ConflictMode = "error"
	}

	fsys, archive, ok := requestFolderName(c, req.Path)
	if !ok {
		return
	}
	archivePath, err := fsys.RealPath(archive)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "archive not found"})
		return
	}

	// Destination: explicit override or a folder named after the archive. Never
	// the home folder itself: extraction is staged in the destination's
	// parent, and a single item goes there too.
	destRel := req.Dest
	if destRel == "" {
		destRel = filepath.Join(filepath.Dir(archive), archiveBaseName(archive))
	}
	dest, err := userfs.CleanChild(destRel)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Extract into a fresh folder next to the destination first, then move the
	// result into place: a failed extract only ever removes that folder.
	staging, err := createStagingFolder(fsys, filepath.Dir(dest), ".extract-tmp-")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer fsys.RemoveAll(staging)
	contents := filepath.Join(staging, filepath.Base(dest))
	if err := fsys.Mkdir(contents, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	realContents, err := fsys.RealPath(contents)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	// Nobody knows how much comes out of it.
	err = keepingSpaceFree(fsys, staging, storageRoomOf(c, fsys), func(ctx context.Context) error {
		return extractArchive(ctx, fsys, archivePath, contents, realContents, req.Password)
	})
	if err != nil {
		respondArchiveError(c, http.StatusInternalServerError, err)
		return
	}
	// Archives can hold symbolic links, which 7z and unrar recreate. None are
	// kept: an extracted file is always a file of the user's own.
	if err := removeLinks(fsys, staging); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// staging holds the folder named after the archive; a single item skips
	// that folder, and an explicit destination receives the contents.
	from, into := staging, filepath.Dir(dest)
	if req.Dest != "" {
		from, into = contents, dest
	} else if entries, err := fsys.ReadDir(contents); err == nil && len(entries) == 1 {
		from = contents
	}

	if req.ConflictMode == "error" {
		if conflicts := mergeConflicts(fsys, from, into); len(conflicts) > 0 {
			c.JSON(http.StatusConflict, gin.H{"error": "conflict", "conflicts": conflicts})
			return
		}
	}
	if err := mergeInto(fsys, from, into, req.ConflictMode); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "extracted"})
}

// CanExtract reports whether the file at path is a supported archive format.
func CanExtract(name string) bool {
	lower := strings.ToLower(name)
	for _, ext := range []string{".zip", ".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz", ".tar.zst", ".rar", ".7z"} {
		if strings.HasSuffix(lower, ext) {
			return true
		}
	}
	return false
}

// archiveBaseName strips all archive-related extensions from the filename.
func archiveBaseName(path string) string {
	base := filepath.Base(path)
	lower := strings.ToLower(base)
	for _, ext := range []string{".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"} {
		if strings.HasSuffix(lower, ext) {
			return base[:len(base)-len(ext)]
		}
	}
	return strings.TrimSuffix(base, filepath.Ext(base))
}

// extractArchive extracts the archive at archivePath (its real location) into
// the folder dest in the user's folder, until ctx ends. Our own ZIP and TAR
// extraction writes through fsys; 7z and unrar write to dest's real location,
// realDest — a fresh staging folder created for them.
func extractArchive(ctx context.Context, fsys *userfs.FS, archivePath, dest, realDest, password string) error {
	ext := strings.ToLower(filepath.Ext(archivePath))
	switch {
	case ext == ".zip" && password == "":
		return extractZip(ctx, fsys, archivePath, dest)
	case isTar(archivePath) && password == "":
		return extractTar(ctx, fsys, archivePath, dest)
	case ext == ".rar":
		return extractUnrar(ctx, archivePath, realDest, password)
	}
	return extract7z(ctx, archivePath, realDest, password)
}

// createStagingFolder creates a new folder with a random name starting with
// prefix in the folder dir, and returns its name.
func createStagingFolder(fsys *userfs.FS, dir, prefix string) (string, error) {
	for attempt := 0; attempt < 100; attempt++ {
		name := filepath.Join(dir, prefix+rand.Text())
		err := fsys.Mkdir(name, 0o755)
		if os.IsExist(err) {
			continue
		}
		return name, err
	}
	return "", fmt.Errorf("no free temporary name in %s", dir)
}

// removeLinks deletes every symbolic link under the folder dir.
func removeLinks(fsys *userfs.FS, dir string) error {
	var links []string
	err := fsys.WalkDir(dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.Type()&fs.ModeSymlink != 0 {
			links = append(links, name)
		}
		return nil
	})
	if err != nil {
		return err
	}
	for _, link := range links {
		if err := fsys.Remove(link); err != nil {
			return err
		}
	}
	return nil
}

// mergeConflicts lists, as paths relative to into, the entries of the folder
// from that mergeInto would put where something already is. Folders on both
// sides are merged, so only what's inside them counts.
func mergeConflicts(fsys *userfs.FS, from, into string) []string {
	var conflicts []string
	var walk func(rel string)
	walk = func(rel string) {
		entries, _ := fsys.ReadDir(filepath.Join(from, rel))
		for _, entry := range entries {
			entryRel := filepath.Join(rel, entry.Name())
			target, err := fsys.Lstat(filepath.Join(into, entryRel))
			switch {
			case err != nil:
			case entry.IsDir() && target.IsDir():
				walk(entryRel)
			default:
				conflicts = append(conflicts, filepath.ToSlash(entryRel))
			}
		}
	}
	walk("")
	return conflicts
}

// mergeInto moves every entry of the folder from into the folder into,
// merging folders that exist on both sides. Anything else already there is
// replaced with "replace", kept next to the new entry with "rename" (which
// gets " (n)"), and otherwise left alone, failing the merge.
func mergeInto(fsys *userfs.FS, from, into, mode string) error {
	if err := fsys.MkdirAll(into, 0o755); err != nil {
		return err
	}
	entries, err := fsys.ReadDir(from)
	if err != nil {
		return err
	}
	existing, claimed := buildExistingMap(fsys, into)
	for _, entry := range entries {
		source, target := filepath.Join(from, entry.Name()), filepath.Join(into, entry.Name())
		if info, err := fsys.Lstat(target); err == nil {
			if entry.IsDir() && info.IsDir() {
				if err := mergeInto(fsys, source, target, mode); err != nil {
					return err
				}
				continue
			}
			switch mode {
			case "replace":
				if err := fsys.RemoveAll(target); err != nil {
					return err
				}
			case "rename":
				target = filepath.Join(into, findFreeName(entry.Name(), existing, claimed))
			default:
				return fmt.Errorf("%s already exists", entry.Name())
			}
		}
		claimed[filepath.Base(target)] = true
		if err := moveEntry(fsys, source, target); err != nil {
			return err
		}
	}
	return nil
}

// archiveTarget is where an archive entry named entryName goes inside the
// folder dest; false when the name would land outside it.
func archiveTarget(dest, entryName string) (string, bool) {
	target := filepath.Join(dest, filepath.Clean(filepath.FromSlash(entryName)))
	return target, isWithin(dest, target) && target != dest
}

// writeEntry writes one extracted file to name in the user's folder, with the
// permission bits it had in the archive (so scripts stay executable); special
// bits like setuid are dropped.
func writeEntry(fsys *userfs.FS, name string, content io.Reader, mode os.FileMode) error {
	if err := fsys.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	out, err := fsys.Create(name)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, content); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if perm := mode.Perm(); perm != 0 {
		return fsys.Chmod(name, perm|0o200) // keep it writable for its owner
	}
	return nil
}

// --- ZIP ---

// zipEntryName is the entry's name as text. A name that isn't valid UTF-8 is
// in the old DOS code page CP437 (as the ZIP spec says and Windows writes),
// and was otherwise extracted as raw bytes that can't be shown, opened or
// deleted. Valid UTF-8 is kept even without the ZIP's UTF-8 flag: many tools
// leave the flag out.
func zipEntryName(f *zip.File) string {
	if utf8.ValidString(f.Name) {
		return f.Name
	}
	if decoded, err := charmap.CodePage437.NewDecoder().String(f.Name); err == nil {
		return decoded
	}
	return strings.ToValidUTF8(f.Name, "_")
}

// zipEncrypted reports whether the zip entry's contents are encrypted (its
// first general purpose flag; set for AES too).
func zipEncrypted(f *zip.File) bool {
	return f.Flags&0x1 != 0
}

func listZip(path string) ([]ArchiveEntry, error) {
	r, err := zip.OpenReader(path)
	if err != nil {
		return nil, err
	}
	defer r.Close()

	var listing archiveListing
	for _, f := range r.File {
		if err := listing.add(ArchiveEntry{
			Name:      zipEntryName(f),
			Size:      int64(f.UncompressedSize64),
			IsDir:     f.FileInfo().IsDir(),
			Encrypted: zipEncrypted(f),
		}); err != nil {
			return nil, err
		}
	}
	return listing.entries, nil
}

// extractZip extracts the zip at archivePath into the folder dest, writing
// only regular files and folders (a link entry is written as a plain file
// holding its target's name).
func extractZip(ctx context.Context, fsys *userfs.FS, archivePath, dest string) error {
	r, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}
	defer r.Close()

	for _, f := range r.File {
		if ctx.Err() != nil {
			return context.Cause(ctx)
		}
		target, ok := archiveTarget(dest, zipEntryName(f))
		if !ok {
			continue // would land outside dest
		}
		if f.FileInfo().IsDir() {
			if err := fsys.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		rc, err := f.Open()
		if err != nil {
			if err == zip.ErrAlgorithm || zipEncrypted(f) {
				return errPasswordRequired
			}
			return err
		}
		err = writeEntry(fsys, target, unpackedReader{ctx, rc}, f.Mode())
		rc.Close()
		if err != nil {
			if zipEncrypted(f) && ctx.Err() == nil {
				return errPasswordRequired
			}
			return err
		}
	}
	return nil
}

// --- TAR ---

func isTar(path string) bool {
	lower := strings.ToLower(path)
	return strings.HasSuffix(lower, ".tar") ||
		strings.HasSuffix(lower, ".tar.gz") ||
		strings.HasSuffix(lower, ".tgz") ||
		strings.HasSuffix(lower, ".tar.bz2") ||
		strings.HasSuffix(lower, ".tar.xz") ||
		strings.HasSuffix(lower, ".tar.zst")
}

// openTar opens the tar at path, compressed or not, to be read until ctx ends.
func openTar(ctx context.Context, path string) (*tar.Reader, io.Closer, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, err
	}
	reader, closer, err := decompressed(f, strings.ToLower(path))
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	return tar.NewReader(unpackedReader{ctx, reader}), closer, nil
}

// decompressed reads f, a file of that (lowercase) name, uncompressed; closer
// closes f as well.
func decompressed(f *os.File, name string) (reader io.Reader, closer io.Closer, err error) {
	switch {
	case strings.HasSuffix(name, ".gz"), strings.HasSuffix(name, ".tgz"):
		gz, err := gzip.NewReader(f)
		if err != nil {
			return nil, nil, err
		}
		return gz, multiCloser{gz, f}, nil
	case strings.HasSuffix(name, ".bz2"):
		return bzip2.NewReader(f), f, nil
	case strings.HasSuffix(name, ".xz"):
		// Not the usual library (ulikunitz/xz): it keeps as much as the file says,
		// up to 4 GB.
		xzReader, err := xz.NewReader(f, maxArchiveWindow)
		return xzReader, f, unpackError(err)
	case strings.HasSuffix(name, ".zst"):
		// In this goroutine: the decoder crashing in one of its own, on a crafted
		// file, would take the server with it.
		zstdReader, err := zstd.NewReader(f, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxWindow(maxArchiveWindow))
		if err != nil {
			return nil, nil, err
		}
		return zstdReader, multiCloser{zstdCloser{zstdReader}, f}, nil
	}
	return f, f, nil
}

// zstdCloser adapts zstd.Decoder, whose Close returns nothing, to io.Closer.
type zstdCloser struct{ decoder *zstd.Decoder }

func (closer zstdCloser) Close() error {
	closer.decoder.Close()
	return nil
}

type multiCloser []io.Closer

func (m multiCloser) Close() error {
	var last error
	for _, c := range m {
		if err := c.Close(); err != nil {
			last = err
		}
	}
	return last
}

func listTar(ctx context.Context, path string) ([]ArchiveEntry, error) {
	tr, closer, err := openTar(ctx, path)
	if err != nil {
		return nil, err
	}
	defer closer.Close()

	var listing archiveListing
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		if err := listing.add(ArchiveEntry{
			Name:  hdr.Name,
			Size:  hdr.Size,
			IsDir: hdr.Typeflag == tar.TypeDir,
		}); err != nil {
			return nil, err
		}
	}
	return listing.entries, nil
}

// extractTar extracts the tar at archivePath into the folder dest, writing
// only regular files and folders: links and special entries are skipped.
func extractTar(ctx context.Context, fsys *userfs.FS, archivePath, dest string) error {
	tr, closer, err := openTar(ctx, archivePath)
	if err != nil {
		return err
	}
	defer closer.Close()

	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}

		target, ok := archiveTarget(dest, hdr.Name)
		if !ok {
			continue // would land outside dest
		}
		// Only real files and folders: not links, devices, or metadata entries
		// such as the PAX global header.
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := fsys.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := writeEntry(fsys, target, tr, hdr.FileInfo().Mode()); err != nil {
				return err
			}
		}
	}
	return nil
}

// --- Tools ---

// listWithTool runs a tool that lists an archive, until ctx ends, and hands what
// it writes to parse as it comes.
func listWithTool(ctx context.Context, parse func(io.Reader) ([]ArchiveEntry, error), tool string, args ...string) ([]ArchiveEntry, error) {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	cmd := media.Command(ctx, tool, args...)
	var messages, written headWriter
	cmd.Stderr = &messages
	output, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("%s: %w", tool, err)
	}
	entries, parseErr := parse(io.TeeReader(output, &written))
	if parseErr != nil {
		stop()
	}
	io.Copy(io.Discard, output)
	err = cmd.Wait()
	if parseErr != nil {
		return nil, parseErr
	}
	if err != nil {
		if mentionsPassword(messages.String() + written.String()) {
			return nil, errPasswordRequired
		}
		return nil, fmt.Errorf("%s: %w", tool, err)
	}
	return entries, nil
}

// extractWithTool runs a tool that extracts an archive, until ctx ends.
func extractWithTool(ctx context.Context, tool string, args ...string) error {
	cmd := media.Command(ctx, tool, args...)
	var messages headWriter
	cmd.Stderr = &messages
	err := cmd.Run()
	if err != nil && mentionsPassword(messages.String()) {
		return errPasswordRequired
	}
	return err
}

// lineScanner reads a tool's output line by line; a line may hold a path as long
// as they get.
func lineScanner(output io.Reader) *bufio.Scanner {
	scanner := bufio.NewScanner(output)
	scanner.Buffer(nil, 1<<20)
	return scanner
}

// --- RAR (unrar) ---

func listUnrar(ctx context.Context, path, password string) ([]ArchiveEntry, error) {
	args := []string{"l"}
	if password != "" {
		args = append(args, "-p"+password)
	}
	return listWithTool(ctx, parseUnrarList, "unrar", append(args, path)...)
}

// parseUnrarList parses the output of "unrar l". Between the two "---"
// separator lines, each file is a line of a mark ('*' when encrypted, else a
// space), its attributes right-aligned in 10 columns (Unix "-rw-r--r--" or
// Windows "..A...."), size, date, time and name:
//
//	 -rw-r--r--       1234  2023-01-01 12:00  file.txt
//	*    ..A....       1234  2023-01-01 12:00  secret.txt
//	    ...D...          0  2023-01-01 12:00  folder
func parseUnrarList(output io.Reader) ([]ArchiveEntry, error) {
	var listing archiveListing
	scanner := lineScanner(output)
	inData := false

	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(strings.TrimSpace(line), "---") {
			if inData {
				break // second separator — done
			}
			inData = true
			continue
		}
		if !inData {
			continue
		}
		encrypted := strings.HasPrefix(line, "*")
		fields := strings.Fields(strings.TrimPrefix(line, "*"))
		if len(fields) < 5 {
			continue
		}
		attrs := fields[0]
		var size int64
		fmt.Sscanf(fields[1], "%d", &size)
		name := strings.Join(fields[4:], " ")
		if err := listing.add(ArchiveEntry{
			Name:      name,
			Size:      size,
			IsDir:     unrarIsDir(attrs) || strings.HasSuffix(name, "/"),
			Encrypted: encrypted,
		}); err != nil {
			return nil, err
		}
	}
	return listing.entries, nil
}

// unrarIsDir reports whether unrar's attributes are a folder's: Unix ones
// start with 'd', Windows ones ("IC.D...") have D fourth.
func unrarIsDir(attrs string) bool {
	if strings.HasPrefix(attrs, "d") {
		return true
	}
	return len(attrs) == 7 && attrs[3] == 'D'
}

func extractUnrar(ctx context.Context, src, dest, password string) error {
	args := []string{"x", "-y"}
	if password != "" {
		args = append(args, "-p"+password)
	}
	return extractWithTool(ctx, "unrar", append(args, src, dest+string(os.PathSeparator))...)
}

// --- 7z ---

func list7z(ctx context.Context, path, password string) ([]ArchiveEntry, error) {
	// Always pass -p (even empty) so 7z doesn't prompt for a password on stdin,
	// which causes it to exit 255 in non-interactive environments.
	return listWithTool(ctx, parse7zList, "7z", "l", "-slt", "-p"+password, path)
}

func parse7zList(output io.Reader) ([]ArchiveEntry, error) {
	var listing archiveListing
	var current ArchiveEntry
	scanner := lineScanner(output)
	inBlock := false

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "----------" {
			inBlock = true
			continue
		}
		if !inBlock {
			continue
		}
		if line == "" && current.Name != "" {
			if err := listing.add(current); err != nil {
				return nil, err
			}
			current = ArchiveEntry{}
			continue
		}
		if key, val, ok := strings.Cut(line, " = "); ok {
			key = strings.TrimSpace(key)
			val = strings.TrimSpace(val)
			switch key {
			case "Path":
				current.Name = val
			case "Size":
				fmt.Sscanf(val, "%d", &current.Size)
			case "Attributes":
				current.IsDir = strings.HasPrefix(val, "D")
			case "Encrypted":
				current.Encrypted = val == "+"
			}
		}
	}
	if current.Name != "" {
		if err := listing.add(current); err != nil {
			return nil, err
		}
	}
	return listing.entries, nil
}

func extract7z(ctx context.Context, src, dest, password string) error {
	// Always pass -p so 7z doesn't prompt for a password on stdin.
	return extractWithTool(ctx, "7z", "x", "-y", "-o"+dest, "-p"+password, src)
}
