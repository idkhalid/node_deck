#!/usr/bin/env bash
set -euo pipefail

mkdir -p bin

echo "Building vps-agent for linux/amd64..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o bin/vps-agent-linux-amd64 .

echo "Building vps-agent for linux/arm64..."
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -ldflags="-s -w" -o bin/vps-agent-linux-arm64 .

echo "Done! Binaries created in agent/bin/"
