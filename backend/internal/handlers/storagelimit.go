package handlers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"files/internal/diskusage"
	"files/internal/userfs"

	"github.com/gin-gonic/gin"
)

// A user can have a limit on what their home folder may take on disk
// (users.storage_limit, set by an admin). What would go over it is refused —
// uploads, copies, extracting, compressing, screenshots — before anything in the
// folder has changed. Nothing is deleted because of a limit: a folder that takes
// more already keeps what it has, and moving, renaming, deleting and typing in a
// file go on as ever.

// storageRoom is what a user may still add to their folder. Without a limit it is
// nil, and everything fits.
type storageRoom struct {
	fsys  *userfs.FS
	limit int64
	size  *folderSize
}

// folderSize is what a home folder takes on disk as far as it's known: measuring
// it means looking at every file, so it's done only now and then, and what is
// written meanwhile is added.
type folderSize struct {
	mu         sync.Mutex
	bytes      int64
	measuredAt time.Time
}

// folderSizes holds a *folderSize for each home folder with a limit, by its path:
// shared by all that is being written to it at the same time.
var folderSizes sync.Map

// folderSizeKept: how long a size is relied on. Too high a size (something was
// deleted since) does no harm, as nothing is refused before measuring again.
const folderSizeKept = 10 * time.Minute

// storageRoomOf returns the room the request's user has in fsys, their folder.
func storageRoomOf(c *gin.Context, fsys *userfs.FS) *storageRoom {
	limit := c.GetInt64("storageLimit")
	if limit <= 0 {
		return nil
	}
	size, _ := folderSizes.LoadOrStore(userRoot(c), &folderSize{})
	return &storageRoom{fsys: fsys, limit: limit, size: size.(*folderSize)}
}

// storageFullError: something would take a user's folder over its limit.
type storageFullError struct{ limit int64 }

func (full storageFullError) Error() string {
	return fmt.Sprintf("not enough space: this would go over your limit of %s", formatSize(full.limit))
}

// formatSize writes a size as the app does (formatSize in utils/formatters.ts).
func formatSize(bytes int64) string {
	units := []string{"B", "KB", "MB", "GB", "TB"}
	size, unit := float64(bytes), 0
	for size >= 1024 && unit < len(units)-1 {
		size, unit = size/1024, unit+1
	}
	if unit == 0 {
		return fmt.Sprintf("%d B", bytes)
	}
	return fmt.Sprintf("%.1f %s", size, units[unit])
}

// measured looks at the whole folder again and returns what it takes.
func (room *storageRoom) measured() int64 {
	room.size.mu.Lock()
	defer room.size.mu.Unlock()
	return room.measure()
}

// measure is measured for who holds the lock: whatever is written to the folder
// waits meanwhile, so nothing is counted twice.
func (room *storageRoom) measure() int64 {
	var totals diskusage.Totals
	diskusage.Count(context.Background(), room.fsys, []string{"."}, &totals, func() {})
	room.size.bytes, room.size.measuredAt = totals.Disk, time.Now()
	return totals.Disk
}

// check adds what has been written, and fails when the folder is over the limit
// with that and what is still coming. The folder is measured before it says so.
func (room *storageRoom) check(written, coming int64) error {
	if room == nil {
		return nil
	}
	size := room.size
	size.mu.Lock()
	defer size.mu.Unlock()
	size.bytes += written
	if coming <= room.limit-size.bytes && time.Since(size.measuredAt) < folderSizeKept {
		return nil
	}
	if coming > room.limit-room.measure() {
		return storageFullError{room.limit}
	}
	return nil
}

// fits fails when there's no room for that many bytes more.
func (room *storageRoom) fits(bytes int64) error { return room.check(0, bytes) }

// wrote notes that many bytes more on disk, and fails when that was too much.
func (room *storageRoom) wrote(bytes int64) error { return room.check(bytes, 0) }

// take is for something small that is written at once: it fits and is noted, or
// it fails.
func (room *storageRoom) take(bytes int64) error {
	if err := room.fits(bytes); err != nil {
		return err
	}
	return room.wrote(bytes)
}

// fitsCopyOf fails when there's no room for a copy of names (files, or folders
// with all that is in them).
func (room *storageRoom) fitsCopyOf(names []string) error {
	if room == nil {
		return nil
	}
	var totals diskusage.Totals
	diskusage.Count(context.Background(), room.fsys, names, &totals, func() {})
	return room.fits(totals.Apparent) // written in full, whatever they take now
}

// limited is out, where writing fails once the room is used up.
func (room *storageRoom) limited(out io.Writer) io.Writer {
	if room == nil {
		return out
	}
	return limitedWriter{out, room}
}

type limitedWriter struct {
	out  io.Writer
	room *storageRoom
}

func (limited limitedWriter) Write(content []byte) (int, error) {
	count, err := limited.out.Write(content)
	if err == nil {
		err = limited.room.wrote(int64(count))
	}
	return count, err
}

// following returns a function that notes what was written to folder since the
// last call, and fails when that was too much: for tools that write by themselves.
func (room *storageRoom) following(folder string) func() error {
	if room == nil {
		return func() error { return nil }
	}
	var noted int64
	return func() error {
		var totals diskusage.Totals
		diskusage.Count(context.Background(), room.fsys, []string{folder}, &totals, func() {})
		written := totals.Disk - noted
		noted = totals.Disk
		return room.wrote(written)
	}
}

// isOutOfSpace reports whether err is about a limit or the disk itself.
func isOutOfSpace(err error) bool {
	return errors.Is(err, errDiskNearlyFull) || errors.As(err, &storageFullError{})
}

// respondWriteError answers that something couldn't be written: for lack of space
// with 507, else with 500.
func respondWriteError(c *gin.Context, err error) {
	status := http.StatusInternalServerError
	if isOutOfSpace(err) {
		status = http.StatusInsufficientStorage
	}
	c.JSON(status, gin.H{"error": err.Error()})
}

// GET /api/v1/files/room?size=<bytes>
// Whether the user has room for that much more: 200, or 507 saying why not. Asked
// before an upload, which a browser would send in full, or give up on without
// reading the answer.
func (h *FileOpsHandler) Room(c *gin.Context) {
	size, err := strconv.ParseInt(c.Query("size"), 10, 64)
	if err != nil || size < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "size required"})
		return
	}
	fsys, _, ok := requestFolderName(c, "")
	if !ok {
		return
	}
	if err := storageRoomOf(c, fsys).fits(size); err != nil {
		respondWriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"fits": true})
}
