package docker

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestCollectFromHTTP(t *testing.T) {
	mockTransport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/containers/json":
			body := `[
				{
					"Id": "a1b2c3d4e5f67890",
					"Names": ["/nginx-proxy"],
					"Image": "nginx:alpine",
					"State": "running",
					"Status": "Up 5 days",
					"Ports": [{"PrivatePort": 80, "PublicPort": 80, "Type": "tcp"}]
				},
				{
					"Id": "f0e1d2c3b4a56789",
					"Names": ["/certbot"],
					"Image": "certbot/certbot",
					"State": "exited",
					"Status": "Exited (0) 2 days ago",
					"Ports": []
				}
			]`
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(body)),
				Header:     make(http.Header),
			}, nil
		case "/containers/a1b2c3d4e5f67890/stats":
			body := `{
				"cpu_stats": {
					"cpu_usage": {"total_usage": 200000000},
					"system_cpu_usage": 10000000000,
					"online_cpus": 2
				},
				"precpu_stats": {
					"cpu_usage": {"total_usage": 100000000},
					"system_cpu_usage": 9000000000
				},
				"memory_stats": {
					"usage": 40000000,
					"stats": {"cache": 6445568}
				}
			}`
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(body)),
				Header:     make(http.Header),
			}, nil
		default:
			return &http.Response{
				StatusCode: http.StatusNotFound,
				Body:       io.NopCloser(strings.NewReader("")),
				Header:     make(http.Header),
			}, nil
		}
	})

	client := &Client{
		SocketPath: "",
		HTTPClient: &http.Client{Transport: mockTransport},
	}

	info := client.collectFromHTTP(context.Background())
	if !info.Available {
		t.Fatalf("expected Docker to be available")
	}
	if info.Running != 1 || info.Total != 2 {
		t.Fatalf("expected running=1 total=2, got running=%d total=%d", info.Running, info.Total)
	}
	if len(info.Containers) != 2 {
		t.Fatalf("expected 2 containers, got %d", len(info.Containers))
	}

	nginx := info.Containers[0]
	if nginx.ID != "a1b2c3d4e5f6" || nginx.Name != "nginx-proxy" {
		t.Fatalf("unexpected container identity: %+v", nginx)
	}
	if nginx.CPUPercent != 20.0 {
		t.Fatalf("expected CPU 20.0%%, got %.1f%%", nginx.CPUPercent)
	}
	if nginx.MemUsedBytes != 33554432 {
		t.Fatalf("expected MemUsedBytes 33554432, got %d", nginx.MemUsedBytes)
	}
	if len(nginx.Ports) != 1 || nginx.Ports[0] != "80:80" {
		t.Fatalf("unexpected ports: %+v", nginx.Ports)
	}
}
