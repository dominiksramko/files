package handlers

import (
	"context"
	"errors"
	"syscall"
	"time"
)

// diskSpace is what a disk has in all and what is left, in bytes and in files
// (inodes; 0 of 0 on file systems that don't count them).
type diskSpace struct {
	total, free           uint64
	totalFiles, freeFiles uint64
}

// diskSpaceAt returns the space on the disk that holds path. A variable so tests
// can fill a disk up.
var diskSpaceAt = func(path string) (diskSpace, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return diskSpace{}, err
	}
	blockSize := uint64(stat.Bsize) //nolint:unconvert // int64 on Linux, int32 on macOS
	return diskSpace{
		total: stat.Blocks * blockSize, free: stat.Bavail * blockSize,
		totalFiles: stat.Files, freeFiles: stat.Ffree,
	}, nil
}

// nearlyFull: a twentieth is left, or a gigabyte on a larger disk.
func (space diskSpace) nearlyFull() bool {
	return space.free < min(space.total/20, 1<<30) || space.freeFiles < space.totalFiles/20
}

// errDiskNearlyFull: stopped to leave some space on the disk.
var errDiskNearlyFull = errors.New("not enough free space: stopped before the disk was full")

// diskCheckInterval: how often the space is looked at while something is written.
const diskCheckInterval = 100 * time.Millisecond

// keepingSpaceFree runs work, which writes nobody knows how much below path, and
// ends its ctx once the disk is nearly full: whatever else is on it, such as the
// database and other users' folders, needs some too.
func keepingSpaceFree(path string, work func(ctx context.Context) error) error {
	ctx, stop := context.WithCancelCause(context.Background())
	defer stop(nil)
	check := func() {
		if space, err := diskSpaceAt(path); err == nil && space.nearlyFull() {
			stop(errDiskNearlyFull)
		}
	}
	check()
	go func() {
		ticker := time.NewTicker(diskCheckInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				check()
			}
		}
	}()
	err := ctx.Err()
	if err == nil {
		err = work(ctx)
	}
	if err != nil && errors.Is(context.Cause(ctx), errDiskNearlyFull) {
		return errDiskNearlyFull
	}
	return err
}
