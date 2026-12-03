package main

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"files/internal/config"
	"files/internal/testutil"

	"github.com/gin-gonic/gin"
)

// startServer serves handler with newHTTPServer's settings, but a short
// header timeout so the test doesn't wait 10 s; returns the address.
func startServer(t *testing.T, handler http.Handler, headerTimeout time.Duration) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := newHTTPServer("", handler)
	server.ReadHeaderTimeout = headerTimeout
	go server.Serve(listener)
	t.Cleanup(func() { server.Close() })
	return listener.Addr().String()
}

func TestNewHTTPServerTimeouts(t *testing.T) {
	server := newHTTPServer(":8080", http.NotFoundHandler())
	if server.ReadHeaderTimeout != 10*time.Second || server.IdleTimeout != 2*time.Minute {
		t.Errorf("ReadHeaderTimeout = %v, IdleTimeout = %v", server.ReadHeaderTimeout, server.IdleTimeout)
	}
	if server.ReadTimeout != 0 || server.WriteTimeout != 0 {
		t.Errorf("ReadTimeout = %v, WriteTimeout = %v; whole requests must not be time-limited", server.ReadTimeout, server.WriteTimeout)
	}
}

func TestSlowHeadersAreCutOff(t *testing.T) {
	address := startServer(t, http.NotFoundHandler(), 200*time.Millisecond)
	conn, err := net.Dial("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.Write([]byte("GET / HTTP/1.1\r\nHost: x\r\n")) // headers never finish

	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := io.ReadAll(conn); err != nil {
		t.Fatalf("connection still open after the header timeout: %v", err)
	}
}

func TestSlowBodyIsNotCutOff(t *testing.T) {
	// An upload whose body takes longer than the header timeout still arrives.
	received := make(chan string, 1)
	address := startServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		received <- string(body)
	}), 200*time.Millisecond)
	conn, err := net.Dial("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.Write([]byte("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 6\r\n\r\n"))
	for _, part := range []string{"sl", "ow", "ly"} {
		time.Sleep(150 * time.Millisecond)
		conn.Write([]byte(part))
	}
	select {
	case body := <-received:
		if body != "slowly" {
			t.Errorf("body = %q", body)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("slow body never arrived")
	}
	status, _ := bufio.NewReader(conn).ReadString('\n')
	if !strings.Contains(status, "200") {
		t.Errorf("status line = %q", status)
	}
}

// clientIP returns the client address a router trusting proxies sees for a
// request arriving from remoteAddr with the given X-Forwarded-For.
func clientIP(t *testing.T, proxies []string, remoteAddr, forwardedFor string) string {
	t.Helper()
	gin.SetMode(gin.TestMode)
	router := gin.New()
	if err := router.SetTrustedProxies(proxies); err != nil {
		t.Fatal(err)
	}
	router.GET("/", func(c *gin.Context) { c.String(http.StatusOK, c.ClientIP()) })
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = remoteAddr
	request.Header.Set("X-Forwarded-For", forwardedFor)
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	return recorder.Body.String()
}

func TestClientAddressBehindProxy(t *testing.T) {
	tests := []struct {
		name, remoteAddr, want string
	}{
		{"proxy in another container", "172.18.0.5:41000", "198.51.100.7"},
		{"proxy on the host", "127.0.0.1:41000", "198.51.100.7"},
		{"proxy on the LAN", "192.168.1.10:41000", "198.51.100.7"},
		{"client on the internet claiming another address", "203.0.113.9:41000", "203.0.113.9"},
	}
	for _, test := range tests {
		if got := clientIP(t, config.DefaultTrustedProxies, test.remoteAddr, "198.51.100.7"); got != test.want {
			t.Errorf("%s: client = %s, want %s", test.name, got, test.want)
		}
	}
	if got := clientIP(t, nil, "172.18.0.5:41000", "198.51.100.7"); got != "172.18.0.5" {
		t.Errorf("TRUSTED_PROXIES=none: client = %s, want the direct address", got)
	}
}

func TestFrontendHandlerCaching(t *testing.T) {
	publicDir := t.TempDir()
	os.MkdirAll(filepath.Join(publicDir, "assets"), 0o755)
	os.WriteFile(filepath.Join(publicDir, "index.html"), []byte("<html>app</html>"), 0o644)
	os.WriteFile(filepath.Join(publicDir, "assets", "index-abc123.js"), []byte("js"), 0o644)
	os.WriteFile(filepath.Join(publicDir, "favicon.ico"), []byte("ico"), 0o644)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.NoRoute(frontendHandler(publicDir))

	get := func(path, accept string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, path, nil)
		if accept != "" {
			request.Header.Set("Accept", accept)
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder
	}
	tests := []struct {
		path, accept, cache, body string
		status                    int
	}{
		{"/", "text/html", "no-cache", "<html>app</html>", http.StatusOK},
		{"/index.html", "", "no-cache", "", http.StatusMovedPermanently},          // ServeFile sends it to /
		{"/settings", "text/html", "no-cache", "<html>app</html>", http.StatusOK}, // client-side route
		{"/assets/index-abc123.js", "", "public, max-age=31536000, immutable", "js", http.StatusOK},
		{"/favicon.ico", "", "", "ico", http.StatusOK},
		{"/missing.js", "", "", "", http.StatusNotFound},
		{"/../etc/passwd", "", "", "", http.StatusNotFound},
	}
	for _, test := range tests {
		response := get(test.path, test.accept)
		if response.Code != test.status || response.Header().Get("Cache-Control") != test.cache ||
			(test.body != "" && response.Body.String() != test.body) {
			t.Errorf("%s: %d, Cache-Control %q, body %q", test.path, response.Code, response.Header().Get("Cache-Control"), response.Body)
		}
	}
}

func TestShutdownLetsRequestsFinish(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	server := newHTTPServer("", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		time.Sleep(300 * time.Millisecond) // e.g. the end of an upload
		w.Write([]byte("finished"))
	}))
	stop, cancel := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() { served <- serveUntilStopped(stop, server, listener, 5*time.Second) }()

	type result struct {
		body string
		err  error
	}
	response := make(chan result, 1)
	go func() {
		resp, err := http.Get("http://" + listener.Addr().String())
		if err != nil {
			response <- result{err: err}
			return
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		response <- result{body: string(body)}
	}()
	<-started
	cancel() // the stop signal arrives mid-request

	if got := <-response; got.err != nil || got.body != "finished" {
		t.Errorf("request in progress: %q, %v", got.body, got.err)
	}
	if err := <-served; err != nil {
		t.Errorf("serveUntilStopped: %v", err)
	}
	if _, err := http.Get("http://" + listener.Addr().String()); err == nil {
		t.Error("new connections still accepted after shutdown")
	}
}

func TestHealthChecksDatabase(t *testing.T) {
	db := testutil.OpenDB(t)
	gin.SetMode(gin.TestMode)
	check := func() int {
		router := gin.New()
		router.GET("/health", healthHandler(db))
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/health", nil))
		return recorder.Code
	}
	if code := check(); code != http.StatusOK {
		t.Errorf("healthy database: %d", code)
	}
	db.Close()
	if code := check(); code != http.StatusServiceUnavailable {
		t.Errorf("closed database: %d, want 503", code)
	}
}

func TestTitleLookupNeedsAKey(t *testing.T) {
	// Without a key the handler must see no lookup at all (a nil interface,
	// not one holding a nil client), or it would try to use it.
	if lookup := titleLookup(""); lookup != nil {
		t.Errorf("without a key: lookup = %#v, want nil", lookup)
	}
	if lookup := titleLookup("0123456789abcdef"); lookup == nil {
		t.Error("with a key: no lookup")
	}
}
