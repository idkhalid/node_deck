package metrics

import (
	"testing"
	"time"
)

func TestParseMemInfo(t *testing.T) {
	sample := `MemTotal:        8192000 kB
MemFree:         1024000 kB
MemAvailable:    4096000 kB
Buffers:          256000 kB
Cached:          2048000 kB
`
	ram, err := ParseMemInfo(sample)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ram.TotalBytes != 8192000*1024 {
		t.Fatalf("expected total %d, got %d", 8192000*1024, ram.TotalBytes)
	}
	if ram.UsedBytes != 4096000*1024 {
		t.Fatalf("expected used %d, got %d", 4096000*1024, ram.UsedBytes)
	}
	if ram.Percent != 50.0 {
		t.Fatalf("expected 50.0%%, got %.1f%%", ram.Percent)
	}
}

func TestParseUptime(t *testing.T) {
	u, err := ParseUptime("86420.45 172000.12\n")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if u != 86420 {
		t.Fatalf("expected 86420, got %d", u)
	}
}

func TestParseNetDevAndSelectPrimary(t *testing.T) {
	sample := `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000000    1000    0    0    0     0          0         0  1000000    1000    0    0    0     0       0          0
docker0:  50000     500    0    0    0     0          0         0    25000     250    0    0    0     0       0          0
  ens3: 5000000    4000    0    0    0     0          0         0  2500000    2000    0    0    0     0       0          0
`
	parsed, err := ParseNetDev(sample)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	iface, netSample, ok := SelectPrimaryInterface(parsed, "")
	if !ok {
		t.Fatalf("expected interface to be selected")
	}
	if iface != "ens3" {
		t.Fatalf("expected ens3, got %s", iface)
	}
	if netSample.RXBytes != 5000000 || netSample.TXBytes != 2500000 {
		t.Fatalf("unexpected counters: %+v", netSample)
	}
}

func TestComputeNetRates(t *testing.T) {
	t0 := time.Unix(1000, 0)
	t1 := time.Unix(1015, 0)

	rxRate, txRate := ComputeNetRates(
		NetSample{RXBytes: 1000, TXBytes: 2000, At: t0},
		NetSample{RXBytes: 16000, TXBytes: 5000, At: t1},
	)
	if rxRate != 1000 {
		t.Fatalf("expected rxRate 1000, got %d", rxRate)
	}
	if txRate != 200 {
		t.Fatalf("expected txRate 200, got %d", txRate)
	}
}
