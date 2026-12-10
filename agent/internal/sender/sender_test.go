package sender

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nodedeck/agent/internal/metrics"
)

func TestSendHeartbeat(t *testing.T) {
	var gotAuth string
	var gotPayload metrics.HeartbeatPayload

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Fatalf("expected POST, got %s", r.Method)
		}
		gotAuth = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &gotPayload); err != nil {
			t.Fatalf("invalid json payload: %v", err)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	c := NewClient(srv.URL, "secret-token-123")
	err := c.Send(context.Background(), metrics.HeartbeatPayload{
		ServerID:      "biznet-prod-01",
		Timestamp:     "2026-12-10T14:35:00Z",
		UptimeSeconds: 1200,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if gotAuth != "Bearer secret-token-123" {
		t.Fatalf("expected Bearer auth header, got %q", gotAuth)
	}
	if gotPayload.ServerID != "biznet-prod-01" || gotPayload.UptimeSeconds != 1200 {
		t.Fatalf("unexpected payload: %+v", gotPayload)
	}
}

func TestSendHeartbeatErrorStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("unauthorized"))
	}))
	defer srv.Close()

	c := NewClient(srv.URL, "bad-token")
	err := c.Send(context.Background(), metrics.HeartbeatPayload{ServerID: "test"})
	if err == nil {
		t.Fatalf("expected error on 401 response")
	}
}
