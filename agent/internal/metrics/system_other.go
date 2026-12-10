//go:build !linux

package metrics

import "fmt"

// Collector is a non-Linux stub so the package builds cleanly on Windows/macOS during development.
type Collector struct {
	Mount     string
	Interface string
}

// Collect returns an error on non-Linux hosts since /proc is Linux-only.
func (c *Collector) Collect() (uint64, RAMMetrics, DiskMetrics, NetMetrics, error) {
	return 0, RAMMetrics{}, DiskMetrics{}, NetMetrics{}, fmt.Errorf("linux /proc collector is only supported on linux")
}
