package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type SystemHandler struct {
	version string
}

func NewSystemHandler(version string) *SystemHandler {
	return &SystemHandler{version: version}
}

// GET /api/v1/system/disk
// Returns disk space stats for the disk holding the user's own folder (each
// user's folder can be on its own disk or mount) — or, for a user with a storage
// limit, of that: what they may take, and what their folder takes now.
func (h *SystemHandler) DiskSpace(c *gin.Context) {
	fsys, folder, ok := requestFolderName(c, "")
	if !ok {
		return
	}
	realFolder, err := fsys.RealPath(folder)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "your folder doesn't exist"})
		return
	}
	space, err := diskSpaceAt(realFolder)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	used := space.total - space.free
	if room := storageRoomOf(c, fsys); room != nil {
		used = uint64(room.measured())
		space.total = uint64(room.limit)
		space.free = min(space.free, space.total-min(used, space.total))
	}
	var pct float64
	if space.total > 0 {
		pct = float64(used) / float64(space.total) * 100
	}

	c.JSON(http.StatusOK, gin.H{
		"total": space.total,
		"free":  space.free,
		"used":  used,
		"pct":   pct,
	})
}

// GET /api/v1/system/version
func (h *SystemHandler) Version(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"version": h.version})
}
