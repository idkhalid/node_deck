package metrics

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

// HeartbeatPayload represents the full telemetry payload pushed to the panel.
type HeartbeatPayload struct {
	ServerID      string      `json:"server_id"`
	Timestamp     string      `json:"timestamp"`
	UptimeSeconds uint64      `json:"uptime_seconds"`
	RAM           RAMMetrics  `json:"ram"`
	Disk          DiskMetrics `json:"disk"`
	Network       NetMetrics  `json:"network"`
	Docker        DockerInfo  `json:"docker"`
}

// RAMMetrics holds memory usage statistics in bytes and percentage.
type RAMMetrics struct {
	TotalBytes uint64  `json:"total_bytes"`
	UsedBytes  uint64  `json:"used_bytes"`
	Percent    float64 `json:"percent"`
}

// DiskMetrics holds disk usage statistics for a mount point.
type DiskMetrics struct {
	Mount      string  `json:"mount"`
	TotalBytes uint64  `json:"total_bytes"`
	UsedBytes  uint64  `json:"used_bytes"`
	Percent    float64 `json:"percent"`
}

// NetMetrics holds network interface traffic totals and rates.
type NetMetrics struct {
	Interface     string `json:"interface"`
	RXBytesTotal  uint64 `json:"rx_bytes_total"`
	TXBytesTotal  uint64 `json:"tx_bytes_total"`
	RXBytesPerSec uint64 `json:"rx_bytes_per_sec"`
	TXBytesPerSec uint64 `json:"tx_bytes_per_sec"`
}

// DockerInfo holds auto-detected Docker daemon and container summaries.
type DockerInfo struct {
	Available  bool              `json:"available"`
	Running    int               `json:"running"`
	Total      int               `json:"total"`
	Containers []DockerContainer `json:"containers,omitempty"`
}

// DockerContainer describes a single Docker container's status and resource usage.
type DockerContainer struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Image        string   `json:"image"`
	State        string   `json:"state"`
	Status       string   `json:"status"`
	CPUPercent   float64  `json:"cpu_percent"`
	MemUsedBytes uint64   `json:"mem_used_bytes"`
	Ports        []string `json:"ports"`
}

// NetSample stores a point-in-time network counter snapshot for rate calculation.
type NetSample struct {
	RXBytes uint64
	TXBytes uint64
	At      time.Time
}

// RoundPercent rounds a float percentage to 1 decimal place.
func RoundPercent(val float64) float64 {
	return math.Round(val*10) / 10
}

// ParseMemInfo parses /proc/meminfo contents and computes RAMMetrics.
func ParseMemInfo(content string) (RAMMetrics, error) {
	var totalKB, availableKB, freeKB, buffersKB, cachedKB uint64
	var hasTotal, hasAvailable bool

	for _, line := range strings.Split(content, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		key := strings.TrimSuffix(fields[0], ":")
		val, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch key {
		case "MemTotal":
			totalKB = val
			hasTotal = true
		case "MemAvailable":
			availableKB = val
			hasAvailable = true
		case "MemFree":
			freeKB = val
		case "Buffers":
			buffersKB = val
		case "Cached":
			cachedKB = val
		}
	}

	if !hasTotal || totalKB == 0 {
		return RAMMetrics{}, fmt.Errorf("MemTotal not found in /proc/meminfo")
	}

	if !hasAvailable {
		availableKB = freeKB + buffersKB + cachedKB
	}
	if availableKB > totalKB {
		availableKB = totalKB
	}

	totalBytes := totalKB * 1024
	usedBytes := (totalKB - availableKB) * 1024
	percent := RoundPercent(float64(usedBytes) / float64(totalBytes) * 100)

	return RAMMetrics{
		TotalBytes: totalBytes,
		UsedBytes:  usedBytes,
		Percent:    percent,
	}, nil
}

// ParseUptime parses /proc/uptime contents and returns whole uptime seconds.
func ParseUptime(content string) (uint64, error) {
	fields := strings.Fields(content)
	if len(fields) < 1 {
		return 0, fmt.Errorf("empty /proc/uptime")
	}
	secs, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || secs < 0 {
		return 0, fmt.Errorf("invalid uptime value: %q", fields[0])
	}
	return uint64(secs), nil
}

// ParseNetDev parses /proc/net/dev contents and returns rx/tx bytes per interface.
func ParseNetDev(content string) (map[string]NetSample, error) {
	result := make(map[string]NetSample)
	now := time.Now()

	for _, line := range strings.Split(content, "\n") {
		colonIdx := strings.IndexByte(line, ':')
		if colonIdx < 0 {
			continue
		}
		iface := strings.TrimSpace(line[:colonIdx])
		fields := strings.Fields(line[colonIdx+1:])
		if len(fields) < 9 {
			continue
		}
		rx, err := strconv.ParseUint(fields[0], 10, 64)
		if err != nil {
			continue
		}
		tx, err := strconv.ParseUint(fields[8], 10, 64)
		if err != nil {
			continue
		}
		result[iface] = NetSample{
			RXBytes: rx,
			TXBytes: tx,
			At:      now,
		}
	}

	if len(result) == 0 {
		return nil, fmt.Errorf("no interfaces parsed from /proc/net/dev")
	}
	return result, nil
}

// SelectPrimaryInterface chooses the target interface, preferring explicit name,
// then physical NIC prefixes (eth, ens, enp), then any non-virtual interface.
func SelectPrimaryInterface(samples map[string]NetSample, preferred string) (string, NetSample, bool) {
	if preferred != "" {
		if s, ok := samples[preferred]; ok {
			return preferred, s, true
		}
		return "", NetSample{}, false
	}

	var candidates []string
	for name := range samples {
		if name == "lo" || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "docker") || strings.HasPrefix(name, "br-") {
			continue
		}
		candidates = append(candidates, name)
	}
	if len(candidates) == 0 {
		return "", NetSample{}, false
	}

	sort.Slice(candidates, func(i, j int) bool {
		pi := ifacePriority(candidates[i])
		pj := ifacePriority(candidates[j])
		if pi != pj {
			return pi < pj
		}
		return (samples[candidates[i]].RXBytes + samples[candidates[i]].TXBytes) > (samples[candidates[j]].RXBytes + samples[candidates[j]].TXBytes)
	})

	best := candidates[0]
	return best, samples[best], true
}

func ifacePriority(name string) int {
	switch {
	case strings.HasPrefix(name, "eth"):
		return 0
	case strings.HasPrefix(name, "ens"):
		return 1
	case strings.HasPrefix(name, "enp"):
		return 2
	case strings.HasPrefix(name, "wlan"):
		return 3
	default:
		return 4
	}
}

// ComputeNetRates calculates per-second RX/TX rates from two network samples.
func ComputeNetRates(prev, curr NetSample) (rxPerSec, txPerSec uint64) {
	if prev.At.IsZero() || !curr.At.After(prev.At) {
		return 0, 0
	}
	elapsed := curr.At.Sub(prev.At).Seconds()
	if elapsed <= 0 {
		return 0, 0
	}
	if curr.RXBytes >= prev.RXBytes {
		rxPerSec = uint64(float64(curr.RXBytes-prev.RXBytes) / elapsed)
	}
	if curr.TXBytes >= prev.TXBytes {
		txPerSec = uint64(float64(curr.TXBytes-prev.TXBytes) / elapsed)
	}
	return rxPerSec, txPerSec
}
