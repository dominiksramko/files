package loginlimit

import (
	"fmt"
	"testing"
	"time"
)

// newTestLimiter returns a limiter whose clock is *now.
func newTestLimiter(now *time.Time) *Limiter {
	limiter := New()
	limiter.now = func() time.Time { return *now }
	return limiter
}

// fail makes count attempts that all fail (Begin without Succeeded).
func fail(t *testing.T, limiter *Limiter, address, username string, count int) {
	t.Helper()
	for i := 0; i < count; i++ {
		if _, ok := limiter.Begin(Attempt{Address: address, Username: username}); !ok {
			t.Fatalf("attempt %d refused", i+1)
		}
	}
}

func TestAddressLimit(t *testing.T) {
	now := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	limiter := newTestLimiter(&now)
	for i := 0; i < MaxFailures; i++ {
		fail(t, limiter, "203.0.113.9", "user"+string(rune('a'+i)), 1) // different usernames
		now = now.Add(time.Minute)
	}
	wait, ok := limiter.Begin(Attempt{Address: "203.0.113.9", Username: "someone"})
	if ok {
		t.Fatal("11th attempt from the address went through")
	}
	if wait != 5*time.Minute { // the first failure (12:00) leaves the window at 12:15; it's 12:10
		t.Errorf("wait = %v, want 5m", wait)
	}
	if _, ok := limiter.Begin(Attempt{Address: "198.51.100.7", Username: "someone"}); !ok {
		t.Error("another address was refused")
	}
	now = now.Add(5 * time.Minute)
	if _, ok := limiter.Begin(Attempt{Address: "203.0.113.9", Username: "someone"}); !ok {
		t.Error("still refused once the oldest failure left the window")
	}
}

func TestSuccessClearsFailures(t *testing.T) {
	now := time.Now()
	limiter := newTestLimiter(&now)
	fail(t, limiter, "203.0.113.9", "ann", MaxFailures-1)
	limiter.Begin(Attempt{Address: "203.0.113.9", Username: "ann"})
	limiter.Succeeded(Attempt{Address: "203.0.113.9", Username: "ann"})
	fail(t, limiter, "203.0.113.9", "ann", MaxFailures) // a full allowance again
}

func TestUsernameSlowsDown(t *testing.T) {
	now := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	limiter := newTestLimiter(&now)
	for i := 0; i < MaxFailures; i++ {
		fail(t, limiter, "203.0.113."+string(rune('0'+i)), "admin", 1) // spread over addresses
	}
	wait, ok := limiter.Begin(Attempt{Address: "198.51.100.7", Username: "ADMIN"}) // any address, any case
	if ok || wait != SlowInterval {
		t.Fatalf("Begin = %v, %v; want refused for %v", wait, ok, SlowInterval)
	}
	now = now.Add(SlowInterval)
	if _, ok := limiter.Begin(Attempt{Address: "198.51.100.7", Username: "admin"}); !ok {
		t.Fatal("no attempt let through after a minute")
	}
	if _, ok := limiter.Begin(Attempt{Address: "198.51.100.8", Username: "admin"}); ok {
		t.Error("a second attempt in the same minute went through")
	}
	if _, ok := limiter.Begin(Attempt{Address: "198.51.100.7", Username: "bob"}); !ok {
		t.Error("another username was slowed down")
	}
}

func TestParallelAttemptsCount(t *testing.T) {
	// Each attempt counts as soon as it begins, before its password is checked.
	now := time.Now()
	limiter := newTestLimiter(&now)
	results := make(chan bool, 50)
	for i := 0; i < 50; i++ {
		go func() {
			_, ok := limiter.Begin(Attempt{Address: "203.0.113.9", Username: "ann"})
			results <- ok
		}()
	}
	allowed := 0
	for i := 0; i < 50; i++ {
		if <-results {
			allowed++
		}
	}
	if allowed != MaxFailures {
		t.Errorf("%d parallel attempts allowed, want %d", allowed, MaxFailures)
	}
}

func TestIPv6CountedPerNetwork(t *testing.T) {
	now := time.Now()
	limiter := newTestLimiter(&now)
	for i := 0; i < MaxFailures; i++ {
		fail(t, limiter, fmt.Sprintf("2001:db8:1:2::%x", i+1), fmt.Sprintf("user%d", i), 1)
	}
	if _, ok := limiter.Begin(Attempt{Address: "2001:db8:1:2:ffff::1", Username: "other"}); ok {
		t.Error("another address in the same /64 went through")
	}
	if _, ok := limiter.Begin(Attempt{Address: "2001:db8:1:3::1", Username: "other"}); !ok {
		t.Error("a different /64 was refused")
	}
}

func TestOldRecordsAreDropped(t *testing.T) {
	now := time.Now()
	limiter := newTestLimiter(&now)
	fail(t, limiter, "203.0.113.9", "ann", 3)
	now = now.Add(Window + cleanupInterval)
	limiter.Begin(Attempt{Address: "198.51.100.7", Username: "bob"}) // triggers the cleanup
	if _, ok := limiter.byAddress["203.0.113.9"]; ok {
		t.Error("stale address record kept")
	}
	if _, ok := limiter.byUsername["ann"]; ok {
		t.Error("stale username record kept")
	}
}

// Somebody with a few addresses can take the one attempt a minute that a username
// has left as soon as it's there, for as long as they like.
func TestAKnownBrowserIsNotKeptOut(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	limiter := newTestLimiter(&now)
	stranger := Attempt{Address: "203.0.113.5", Username: "admin"}
	owner := Attempt{Address: "203.0.113.5", Username: "admin", Browser: "phone"}
	strangerLetIn := 0
	for second := range 3600 {
		now = now.Add(time.Second)
		for _, address := range []string{"198.51.100.1", "198.51.100.2", "198.51.100.3"} {
			limiter.Begin(Attempt{Address: address, Username: "admin"})
		}
		if second < 600 || second%60 != 30 {
			continue
		}
		if _, ok := limiter.Begin(stranger); ok {
			strangerLetIn++
		}
		if wait, ok := limiter.Begin(owner); !ok {
			t.Fatalf("after %d s the owner has to wait %v", second, wait)
		}
		limiter.Succeeded(owner)
	}
	if strangerLetIn > 0 {
		t.Errorf("a browser nobody knows was let in %d times: the attack isn't one", strangerLetIn)
	}
}

func TestAKnownBrowserHasItsOwnLimit(t *testing.T) {
	now := time.Now()
	limiter := newTestLimiter(&now)
	phone := Attempt{Address: "203.0.113.5", Username: "ann", Browser: "phone"}
	for range MaxFailures {
		if _, ok := limiter.Begin(phone); !ok {
			t.Fatal("refused too early")
		}
	}
	if wait, ok := limiter.Begin(phone); ok || wait != Window {
		t.Errorf("one more: %v, %v; want refused for %v", wait, ok, Window)
	}
	// What it did wrong is counted against nobody else.
	for name, attempt := range map[string]Attempt{
		"her laptop":                         {Address: "203.0.113.5", Username: "ann", Browser: "laptop"},
		"her home":                           {Address: "203.0.113.5", Username: "bob"},
		"a browser of hers that isn't known": {Address: "198.51.100.7", Username: "ann"},
	} {
		if _, ok := limiter.Begin(attempt); !ok {
			t.Errorf("%s was refused", name)
		}
	}
	// The right password clears it, and leaves the username slowed down.
	now = now.Add(Window)
	fail(t, limiter, "198.51.100.8", "ann", MaxFailures)
	limiter.Begin(phone)
	limiter.Succeeded(phone)
	if _, ok := limiter.Begin(Attempt{Address: "198.51.100.9", Username: "ann"}); ok {
		t.Error("logging in on the phone ended the slowdown for those who guess")
	}
}
