package handlers

import (
	"database/sql"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"files/internal/models"
	"files/internal/sessions"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

type UsersHandler struct {
	db        *sql.DB
	usersRoot string
	sessions  *sessions.Store
}

func NewUsersHandler(db *sql.DB, usersRoot string, sessionStore *sessions.Store) *UsersHandler {
	return &UsersHandler{db: db, usersRoot: usersRoot, sessions: sessionStore}
}

// GET /api/v1/users
func (h *UsersHandler) List(c *gin.Context) {
	rows, err := h.db.Query(`SELECT ` + userColumns + ` FROM users ORDER BY username`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()

	users := []models.UserResponse{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		users = append(users, u.ToResponse())
	}
	c.JSON(http.StatusOK, users)
}

// POST /api/v1/users
func (h *UsersHandler) Create(c *gin.Context) {
	var req struct {
		Username     string `json:"username" binding:"required"`
		Password     string `json:"password" binding:"required"`
		DisplayName  string `json:"display_name"`
		RootDir      string `json:"root_dir"`
		IsAdmin      bool   `json:"is_admin"`
		StorageLimit int64  `json:"storage_limit" binding:"min=0"` // bytes; 0: no limit
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := validateNewPassword(req.Password); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not hash password"})
		return
	}

	// Without a folder given, the user gets one named after them in USERS_ROOT,
	// created now so their first visit doesn't find it missing.
	rootDir := req.RootDir
	if rootDir == "" {
		if err := validateNewFilename(req.Username); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "username can't be used as a folder name: " + err.Error()})
			return
		}
		rootDir = filepath.Join(h.usersRoot, req.Username)
		if err := os.MkdirAll(rootDir, 0o755); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "could not create the user's folder: " + err.Error()})
			return
		}
	}

	result, err := h.db.Exec(
		`INSERT INTO users (username, password, root_dir, is_admin, display_name, storage_limit) VALUES (?, ?, ?, ?, ?, ?)`,
		req.Username, string(hash), rootDir, req.IsAdmin, req.DisplayName, req.StorageLimit,
	)
	if err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "username already exists"})
		return
	}

	id, _ := result.LastInsertId()
	c.JSON(http.StatusCreated, models.UserResponse{
		ID:            id,
		Username:      req.Username,
		DisplayName:   req.DisplayName,
		RootDir:       rootDir,
		IsAdmin:       req.IsAdmin,
		SubtitlePrefs: models.DefaultSubtitlePrefs(),
		StorageLimit:  req.StorageLimit,
	})
}

// PUT /api/v1/users/:id
func (h *UsersHandler) Update(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	var req struct {
		Password     string  `json:"password"`
		RootDir      string  `json:"root_dir"`
		IsAdmin      *bool   `json:"is_admin"`
		DisplayName  *string `json:"display_name"`
		StorageLimit *int64  `json:"storage_limit" binding:"omitempty,min=0"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Fetch current record
	u, err := scanUser(h.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE id = ?`, id))
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}

	newHash := u.Password
	if req.Password != "" {
		if err := validateNewPassword(req.Password); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		h, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "could not hash password"})
			return
		}
		newHash = string(h)
	}

	if req.RootDir != "" {
		u.RootDir = req.RootDir
	}
	if req.IsAdmin != nil {
		u.IsAdmin = *req.IsAdmin
	}
	if req.DisplayName != nil {
		u.DisplayName = *req.DisplayName
	}
	if req.StorageLimit != nil {
		u.StorageLimit = *req.StorageLimit
	}

	_, err = h.db.Exec(
		`UPDATE users SET password = ?, root_dir = ?, is_admin = ?, display_name = ?, storage_limit = ? WHERE id = ?`,
		newHash, u.RootDir, u.IsAdmin, u.DisplayName, u.StorageLimit, id,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	// A new password ends the user's sessions (an admin editing themselves
	// stays logged in here). Other changes apply to live sessions at once.
	if req.Password != "" {
		keepToken := ""
		if id == c.GetInt64("userID") {
			keepToken = c.GetString("sessionToken")
		}
		if err := h.sessions.DeleteForUser(id, keepToken); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "user updated, but their sessions could not be ended"})
			return
		}
	}

	c.JSON(http.StatusOK, u.ToResponse())
}

// DELETE /api/v1/users/:id
func (h *UsersHandler) Delete(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	// Prevent self-deletion
	if id == c.GetInt64("userID") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot delete yourself"})
		return
	}

	res, err := h.db.Exec(`DELETE FROM users WHERE id = ?`, id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	if err := h.sessions.DeleteForUser(id, ""); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "user deleted, but their sessions could not be ended"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "deleted"})
}
