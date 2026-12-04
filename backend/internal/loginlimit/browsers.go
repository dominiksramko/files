package loginlimit

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"strings"
	"time"
)

const (
	// BrowserLifetime: a browser is known for this long after it was last told so
	// (as long as browsers keep a cookie).
	BrowserLifetime = 400 * 24 * time.Hour
	// refreshAfter: a browser in use is told again once this has passed.
	refreshAfter = 30 * 24 * time.Hour
)

// Browsers tells which browsers have logged in as a user before. Such a browser
// holds a token, signed by the server and good for that user until the password
// changes. It doesn't log anyone in: it only gives its attempts a count of their
// own, so that nobody elsewhere can use them up. Nothing is stored here.
type Browsers struct {
	key []byte
	now func() time.Time
}

// NewBrowsers signs with a key made from the server's secret.
func NewBrowsers(secret string) *Browsers {
	return &Browsers{key: sign([]byte(secret), "known browsers"), now: time.Now}
}

func sign(key []byte, text string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(text))
	return mac.Sum(nil)
}

// signature covers the user, and their password as it is stored: changed, it
// makes every token for them worthless.
func (b *Browsers) signature(id, issued, username, passwordHash string) string {
	text := strings.Join([]string{id, issued, usernameKey(username), passwordHash}, "\n")
	return base64.RawURLEncoding.EncodeToString(sign(b.key, text))
}

// Token makes a token for a browser that has just shown it knows the password.
func (b *Browsers) Token(username, passwordHash string) string {
	id, issued := rand.Text(), strconv.FormatInt(b.now().Unix(), 10)
	return strings.Join([]string{id, issued, b.signature(id, issued, username, passwordHash)}, ".")
}

// Recognize returns what names the browser holding token, "" when it isn't one
// that has logged in as that user; stale when it should get a new one.
func (b *Browsers) Recognize(token, username, passwordHash string) (id string, stale bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", true
	}
	if !hmac.Equal([]byte(parts[2]), []byte(b.signature(parts[0], parts[1], username, passwordHash))) {
		return "", true
	}
	issued, err := strconv.ParseInt(parts[1], 10, 64)
	age := b.now().Sub(time.Unix(issued, 0))
	if err != nil || age >= BrowserLifetime {
		return "", true
	}
	return parts[0], age >= refreshAfter
}
