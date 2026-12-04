package handlers

import (
	"context"
	"errors"
	"sync"
	"syscall"
	"time"

	"files/internal/userfs"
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

// keepingSpaceFree runs work, which writes nobody knows how much to folder, and
// ends its ctx once the disk is nearly full — whatever else is on it, such as the
// database and other users' folders, needs some too — or the user's room used up.
func keepingSpaceFree(fsys *userfs.FS, folder string, room *storageRoom, work func(ctx context.Context) error) error {
	realFolder, err := fsys.RealPath(folder)
	if err != nil {
		return err
	}
	ctx, stop := context.WithCancelCause(context.Background())
	defer stop(nil)
	checkRoom := room.following(folder)
	check := func() {
		if space, err := diskSpaceAt(realFolder); err == nil && space.nearlyFull() {
			stop(errDiskNearlyFull)
		} else if err := checkRoom(); err != nil {
			stop(err)
		}
	}
	check()
	if ctx.Err() != nil {
		return context.Cause(ctx)
	}

	done := make(chan struct{})
	var watching sync.WaitGroup
	watching.Go(func() {
		for pause := diskCheckInterval; ; {
			select {
			case <-done:
				return
			case <-ctx.Done():
				return
			case <-time.After(pause):
				started := time.Now()
				check()
				// Looking at very many files takes a while: most of the time goes to the work.
				pause = max(diskCheckInterval, 4*time.Since(started))
			}
		}
	})
	err = work(ctx)
	close(done)
	watching.Wait()
	if err == nil {
		return checkRoom() // what was written since the last look
	}
	if ctx.Err() != nil {
		return context.Cause(ctx)
	}
	return err
}
