//go:build linux

package metrics

import (
	"os"
	"syscall"
)

// Collector gathers Linux host metrics and tracks previous network counters for rate calculation.
type Collector struct {
	Mount     string
	Interface string
	prevNet   NetSample
	prevIface string
}

// Collect reads RAM, Disk, Network, and Uptime from the Linux host.
func (c *Collector) Collect() (uptime uint64, ram RAMMetrics, disk DiskMetrics, netStats NetMetrics, err error) {
	memRaw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, ram, disk, netStats, err
	}
	ram, err = ParseMemInfo(string(memRaw))
	if err != nil {
		return 0, ram, disk, netStats, err
	}

	uptimeRaw, err := os.ReadFile("/proc/uptime")
	if err == nil {
		uptime, _ = ParseUptime(string(uptimeRaw))
	}

	mount := c.Mount
	if mount == "" {
		mount = "/"
	}
	disk, err = collectDisk(mount)
	if err != nil {
		return 0, ram, disk, netStats, err
	}

	netRaw, err := os.ReadFile("/proc/net/dev")
	if err == nil {
		if samples, parseErr := ParseNetDev(string(netRaw)); parseErr == nil {
			if iface, sample, ok := SelectPrimaryInterface(samples, c.Interface); ok {
				var rxRate, txRate uint64
				if c.prevIface == iface {
					rxRate, txRate = ComputeNetRates(c.prevNet, sample)
				}
				c.prevIface = iface
				c.prevNet = sample
				netStats = NetMetrics{
					Interface:     iface,
					RXBytesTotal:  sample.RXBytes,
					TXBytesTotal:  sample.TXBytes,
					RXBytesPerSec: rxRate,
					TXBytesPerSec: txRate,
				}
			}
		}
	}

	return uptime, ram, disk, netStats, nil
}

func collectDisk(mount string) (DiskMetrics, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(mount, &stat); err != nil {
		return DiskMetrics{}, err
	}
	total := stat.Blocks * uint64(stat.Bsize)
	avail := stat.Bavail * uint64(stat.Bsize)
	var used uint64
	if total >= avail {
		used = total - avail
	}
	var pct float64
	if total > 0 {
		pct = RoundPercent(float64(used) / float64(total) * 100)
	}
	return DiskMetrics{
		Mount:      mount,
		TotalBytes: total,
		UsedBytes:  used,
		Percent:    pct,
	}, nil
}
