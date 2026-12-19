package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientIPHonorsForwardedHeaders(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "172.18.0.1:54321"
	req.Header.Set("X-Forwarded-For", "203.0.113.42, 10.0.0.5")
	if got := ClientIP(req); got != "203.0.113.42" {
		t.Fatalf("ClientIP(X-Forwarded-For chain) = %q, want 203.0.113.42", got)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	req2.RemoteAddr = "172.18.0.1:54321"
	req2.Header.Set("X-Real-IP", "198.51.100.7")
	if got := ClientIP(req2); got != "198.51.100.7" {
		t.Fatalf("ClientIP(X-Real-IP) = %q, want 198.51.100.7", got)
	}

	req3 := httptest.NewRequest(http.MethodGet, "/", nil)
	req3.RemoteAddr = "192.0.2.15:12345"
	if got := ClientIP(req3); got != "192.0.2.15" {
		t.Fatalf("ClientIP(RemoteAddr fallback) = %q, want 192.0.2.15", got)
	}

	req4 := httptest.NewRequest(http.MethodGet, "/", nil)
	req4.RemoteAddr = "172.18.0.1:54321"
	req4.Header.Set("X-Forwarded-For", "not-an-ip, 2001:db8::1")
	if got := ClientIP(req4); got != "2001:db8::1" {
		t.Fatalf("ClientIP(skip invalid, IPv6) = %q, want 2001:db8::1", got)
	}
}
