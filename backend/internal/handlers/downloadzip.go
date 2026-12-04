package handlers

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"

	"files/internal/userfs"
)

// Several files, or folders, are downloaded as one zip that is made while it's sent:
// nothing is built in temp space first, and the work stops when the client goes. What
// is in it can't be changed any more once it's under way, so the app asks first whether
// all of it can be read (CheckZip) and then has the browser download it (DownloadZip).

type zipRequest struct {
	Paths []string `json:"paths"`
	// Go on without what can't be read. The user was told what that is.
	LeaveOutUnreadable bool `json:"leave_out_unreadable"`
}

// readZipRequest gets what to put into the zip. It comes as JSON — in the form field
// "request" when a page's form asks for it, which is how a browser downloads the answer
// to a POST. All inputs are checked to be there, as the status can't say so later.
func readZipRequest(c *gin.Context) (fsys *userfs.FS, names []string, request zipRequest, ok bool) {
	var err error
	if c.ContentType() == gin.MIMEPOSTForm {
		err = json.Unmarshal([]byte(c.PostForm("request")), &request)
	} else {
		err = c.ShouldBindJSON(&request)
	}
	if err != nil || len(request.Paths) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "paths required"})
		return nil, nil, request, false
	}
	names = make([]string, len(request.Paths))
	for i, rel := range request.Paths {
		if names[i], ok = requestName(c, rel); !ok {
			return nil, nil, request, false
		}
	}
	if fsys, err = userFS(c); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return nil, nil, request, false
	}
	for _, name := range names {
		// One that is there but can't be reached is for CheckZip to tell.
		if _, err := fsys.Stat(name); err != nil && !errors.Is(err, fs.ErrPermission) {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found: " + filepath.Base(name)})
			return nil, nil, request, false
		}
	}
	return fsys, names, request, true
}

// maxNamedUnreadable: of more than that, only the number is told.
const maxNamedUnreadable = 100

// POST /api/v1/files/download-zip/check   body: { "paths": ["rel/path1", ...] }
// Tells what of it the server can't read: the first names, and how many there are —
// and whether there is anything that it can.
func (h *FilesHandler) CheckZip(c *gin.Context) {
	fsys, names, _, ok := readZipRequest(c)
	if !ok {
		return
	}
	unreadable, count, readable := []string{}, 0, false
	err := walkInputs(fsys, names, func(name string) {
		count++
		if len(unreadable) < maxNamedUnreadable {
			unreadable = append(unreadable, filepath.ToSlash(name))
		}
	}, func(entry compressEntry, file *os.File) error {
		readable = readable || file != nil
		return c.Request.Context().Err()
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"readable": readable || count == 0, "unreadable": unreadable, "unreadable_count": count})
}

// POST /api/v1/files/download-zip   body: { "paths": [...], "leave_out_unreadable": false }
func (h *FilesHandler) DownloadZip(c *gin.Context) {
	fsys, names, request, ok := readZipRequest(c)
	if !ok {
		return
	}
	var leaveOut func(string)
	if request.LeaveOutUnreadable {
		leaveOut = func(string) {}
	}
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": zipName(names)}))
	c.Status(http.StatusOK)
	c.Writer.Flush() // the browser knows at once that it's a download
	if err := writeZip(fsys, names, leaveOut, c.Writer); err != nil {
		if c.Request.Context().Err() == nil {
			log.Printf("download-zip: %v", err)
		}
		breakOff(c)
	}
}

// zipName: after the only thing in it, or the folder all of it is in.
func zipName(names []string) string {
	name := names[0]
	if len(names) > 1 {
		name = filepath.Dir(name)
		for _, other := range names {
			if filepath.Dir(other) != name {
				name = "."
			}
		}
	}
	if name == "." {
		return "download.zip"
	}
	return strings.TrimSuffix(filepath.Base(name), ".zip") + ".zip"
}

// breakOff ends a response that can't be completed so that the browser, and a proxy in
// between, sees it break: after a proper end, half a file passes for a whole one.
func breakOff(c *gin.Context) {
	connection, _, err := c.Writer.Hijack()
	if err != nil {
		return
	}
	if tcp, ok := connection.(*net.TCPConn); ok {
		tcp.SetLinger(0) // a reset, which also HTTP/1.0 doesn't take for the end
	}
	connection.Close()
}
