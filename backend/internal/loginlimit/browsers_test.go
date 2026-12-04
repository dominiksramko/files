package loginlimit

import (
	"strings"
	"testing"
	"time"
)

func TestBrowsersAreRecognized(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	browsers := NewBrowsers("secret")
	browsers.now = func() time.Time { return now }
	token := browsers.Token("Ann", "hash")

	id, stale := browsers.Recognize(token, "ann", "hash") // the name's case doesn't matter
	if id == "" || stale {
		t.Fatalf("Recognize = %q, %v", id, stale)
	}
	if other, _ := browsers.Recognize(browsers.Token("ann", "hash"), "ann", "hash"); other == "" || other == id {
		t.Errorf("another browser is named %q, the first one %q", other, id)
	}

	restarted := NewBrowsers("secret")
	restarted.now = browsers.now
	if got, _ := restarted.Recognize(token, "ann", "hash"); got != id {
		t.Error("not recognized after a restart")
	}

	now = now.Add(refreshAfter)
	if got, stale := browsers.Recognize(token, "ann", "hash"); got != id || !stale {
		t.Errorf("after a month: %q, %v; want known, and to be told again", got, stale)
	}
	now = now.Add(BrowserLifetime)
	if got, _ := browsers.Recognize(token, "ann", "hash"); got != "" {
		t.Error("recognized after it expired")
	}
}

func TestNothingElseIsRecognized(t *testing.T) {
	browsers := NewBrowsers("secret")
	token := browsers.Token("ann", "hash")
	parts := strings.Split(token, ".")
	for name, test := range map[string]struct{ token, username, passwordHash string }{
		"another user":            {token, "bob", "hash"},
		"a changed password":      {token, "ann", "new hash"},
		"no token":                {"", "ann", "hash"},
		"no signature":            {parts[0] + "." + parts[1] + ".", "ann", "hash"},
		"another server's":        {NewBrowsers("other").Token("ann", "hash"), "ann", "hash"},
		"another name for itself": {"me." + parts[1] + "." + parts[2], "ann", "hash"},
		"a later date":            {parts[0] + ".9999999999." + parts[2], "ann", "hash"},
		"garbage":                 {"a.b.c.d", "ann", "hash"},
	} {
		if id, _ := browsers.Recognize(test.token, test.username, test.passwordHash); id != "" {
			t.Errorf("%s: recognized as %q", name, id)
		}
	}
}
