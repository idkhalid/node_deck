package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/nodedeck/agent/internal/metrics"
)

const DefaultSocketPath = "/var/run/docker.sock"

// Client queries the local Docker Engine API over a Unix domain socket.
type Client struct {
	SocketPath string
	HTTPClient *http.Client
}

// NewClient creates a Docker socket client with a bounded timeout.
func NewClient(socketPath string) *Client {
	if socketPath == "" {
		socketPath = DefaultSocketPath
	}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", socketPath)
		},
	}
	return &Client{
		SocketPath: socketPath,
		HTTPClient: &http.Client{
			Transport: transport,
			Timeout:   4 * time.Second,
		},
	}
}

type apiContainer struct {
	ID     string    `json:"Id"`
	Names  []string  `json:"Names"`
	Image  string    `json:"Image"`
	State  string    `json:"State"`
	Status string    `json:"Status"`
	Ports  []apiPort `json:"Ports"`
}

type apiPort struct {
	PrivatePort uint16 `json:"PrivatePort"`
	PublicPort  uint16 `json:"PublicPort"`
	Type        string `json:"Type"`
}

type apiStats struct {
	CPUStats struct {
		CPUUsage struct {
			TotalUsage  uint64   `json:"total_usage"`
			PercpuUsage []uint64 `json:"percpu_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
		OnlineCPUs     uint64 `json:"online_cpus"`
	} `json:"cpu_stats"`
	PreCPUStats struct {
		CPUUsage struct {
			TotalUsage uint64 `json:"total_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
	} `json:"precpu_stats"`
	MemoryStats struct {
		Usage uint64            `json:"usage"`
		Stats map[string]uint64 `json:"stats"`
	} `json:"memory_stats"`
}

// Collect auto-detects Docker via socket existence and returns container summaries.
// If the socket is absent or unreachable, it returns Available: false without failing the heartbeat.
func (c *Client) Collect(ctx context.Context) metrics.DockerInfo {
	if c.SocketPath != "" {
		if _, err := os.Stat(c.SocketPath); err != nil {
			return metrics.DockerInfo{Available: false}
		}
	}
	return c.collectFromHTTP(ctx)
}

func (c *Client) collectFromHTTP(ctx context.Context) metrics.DockerInfo {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker/containers/json?all=1", nil)
	if err != nil {
		return metrics.DockerInfo{Available: false}
	}
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return metrics.DockerInfo{Available: false}
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return metrics.DockerInfo{Available: false}
	}

	var rawContainers []apiContainer
	if err := json.NewDecoder(resp.Body).Decode(&rawContainers); err != nil {
		return metrics.DockerInfo{Available: false}
	}

	info := metrics.DockerInfo{
		Available:  true,
		Total:      len(rawContainers),
		Containers: make([]metrics.DockerContainer, len(rawContainers)),
	}

	var wg sync.WaitGroup
	for i, rc := range rawContainers {
		if rc.State == "running" {
			info.Running++
		}
		shortID := rc.ID
		if len(shortID) > 12 {
			shortID = shortID[:12]
		}
		name := shortID
		if len(rc.Names) > 0 {
			name = strings.TrimPrefix(rc.Names[0], "/")
		}

		info.Containers[i] = metrics.DockerContainer{
			ID:     shortID,
			Name:   name,
			Image:  rc.Image,
			State:  rc.State,
			Status: rc.Status,
			Ports:  formatPorts(rc.Ports),
		}

		if rc.State == "running" {
			wg.Add(1)
			go func(idx int, fullID string) {
				defer wg.Done()
				cpuPct, memBytes := c.fetchContainerStats(ctx, fullID)
				info.Containers[idx].CPUPercent = cpuPct
				info.Containers[idx].MemUsedBytes = memBytes
			}(i, rc.ID)
		}
	}
	wg.Wait()

	return info
}

func (c *Client) fetchContainerStats(ctx context.Context, containerID string) (float64, uint64) {
	url := fmt.Sprintf("http://docker/containers/%s/stats?stream=false", containerID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return 0, 0
	}
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return 0, 0
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return 0, 0
	}

	var st apiStats
	if err := json.NewDecoder(resp.Body).Decode(&st); err != nil {
		return 0, 0
	}

	return ComputeStats(st)
}

// ComputeStats calculates Docker CPU percentage and memory usage from Docker Engine stats.
func ComputeStats(st apiStats) (float64, uint64) {
	var cpuPct float64
	cpuDelta := float64(st.CPUStats.CPUUsage.TotalUsage) - float64(st.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(st.CPUStats.SystemCPUUsage) - float64(st.PreCPUStats.SystemCPUUsage)
	cpus := float64(st.CPUStats.OnlineCPUs)
	if cpus == 0 {
		cpus = float64(len(st.CPUStats.CPUUsage.PercpuUsage))
	}
	if cpus == 0 {
		cpus = 1
	}
	if sysDelta > 0 && cpuDelta > 0 {
		cpuPct = metrics.RoundPercent((cpuDelta / sysDelta) * cpus * 100.0)
	}

	memUsed := st.MemoryStats.Usage
	cache := st.MemoryStats.Stats["cache"]
	if cache == 0 {
		cache = st.MemoryStats.Stats["inactive_file"]
	}
	if memUsed >= cache {
		memUsed -= cache
	}

	return cpuPct, memUsed
}

func formatPorts(raw []apiPort) []string {
	seen := make(map[string]struct{})
	var out []string
	for _, p := range raw {
		var s string
		if p.PublicPort > 0 {
			s = fmt.Sprintf("%d:%d", p.PublicPort, p.PrivatePort)
		} else if p.PrivatePort > 0 {
			s = fmt.Sprintf("%d", p.PrivatePort)
		} else {
			continue
		}
		if _, exists := seen[s]; !exists {
			seen[s] = struct{}{}
			out = append(out, s)
		}
	}
	sort.Strings(out)
	return out
}
