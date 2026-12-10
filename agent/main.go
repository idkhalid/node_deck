package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/nodedeck/agent/internal/docker"
	"github.com/nodedeck/agent/internal/metrics"
	"github.com/nodedeck/agent/internal/sender"
)

func main() {
	defaultServerID, _ := os.Hostname()
	if env := os.Getenv("NODEDECK_SERVER_ID"); env != "" {
		defaultServerID = env
	}

	defaultInterval := 15
	if env := os.Getenv("NODEDECK_INTERVAL"); env != "" {
		if parsed, err := strconv.Atoi(env); err == nil && parsed > 0 {
			defaultInterval = parsed
		}
	}

	serverID := flag.String("id", defaultServerID, "Unique server ID (env: NODEDECK_SERVER_ID)")
	endpoint := flag.String("endpoint", os.Getenv("NODEDECK_ENDPOINT"), "Heartbeat API URL (env: NODEDECK_ENDPOINT)")
	token := flag.String("token", os.Getenv("NODEDECK_TOKEN"), "Bearer token for authentication (env: NODEDECK_TOKEN)")
	intervalSec := flag.Int("interval", defaultInterval, "Push interval in seconds (env: NODEDECK_INTERVAL)")
	mount := flag.String("mount", envOrDefault("NODEDECK_MOUNT", "/"), "Disk mount path to monitor")
	iface := flag.String("iface", os.Getenv("NODEDECK_IFACE"), "Network interface override (auto-detected if empty)")
	dockerSock := flag.String("docker-sock", envOrDefault("NODEDECK_DOCKER_SOCK", docker.DefaultSocketPath), "Path to Docker Unix socket")
	dryRun := flag.Bool("dry-run", false, "Collect once and print JSON to stdout without sending")
	flag.Parse()

	if !*dryRun && (*endpoint == "" || *token == "") {
		log.Fatal("error: --endpoint and --token (or NODEDECK_ENDPOINT and NODEDECK_TOKEN) are required unless --dry-run is set")
	}
	if *intervalSec < 1 {
		*intervalSec = 15
	}

	sysCollector := &metrics.Collector{
		Mount:     *mount,
		Interface: *iface,
	}
	dockerClient := docker.NewClient(*dockerSock)
	httpSender := sender.NewClient(*endpoint, *token)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	collectAndBuild := func() (metrics.HeartbeatPayload, error) {
		uptime, ram, disk, netStats, err := sysCollector.Collect()
		if err != nil {
			return metrics.HeartbeatPayload{}, err
		}
		dockerInfo := dockerClient.Collect(ctx)
		return metrics.HeartbeatPayload{
			ServerID:      *serverID,
			Timestamp:     time.Now().UTC().Format(time.RFC3339),
			UptimeSeconds: uptime,
			RAM:           ram,
			Disk:          disk,
			Network:       netStats,
			Docker:        dockerInfo,
		}, nil
	}

	if *dryRun {
		payload, err := collectAndBuild()
		if err != nil {
			log.Fatalf("collect failed: %v", err)
		}
		out, _ := json.MarshalIndent(payload, "", "  ")
		fmt.Println(string(out))
		return
	}

	log.Printf("NodeDeck agent started (server_id=%s, interval=%ds, endpoint=%s)", *serverID, *intervalSec, *endpoint)

	// Send initial heartbeat immediately on startup.
	pushOnce(ctx, collectAndBuild, httpSender)

	ticker := time.NewTicker(time.Duration(*intervalSec) * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("NodeDeck agent shutting down cleanly")
			return
		case <-ticker.C:
			pushOnce(ctx, collectAndBuild, httpSender)
		}
	}
}

func pushOnce(ctx context.Context, build func() (metrics.HeartbeatPayload, error), s *sender.Client) {
	payload, err := build()
	if err != nil {
		log.Printf("warn: failed to collect metrics: %v", err)
		return
	}
	if err := s.Send(ctx, payload); err != nil {
		log.Printf("warn: failed to send heartbeat: %v", err)
		return
	}
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
