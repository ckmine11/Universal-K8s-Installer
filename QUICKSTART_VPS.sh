#!/bin/bash
# ==========================================
# KubeEZ - VPS Quickstart Script
# ==========================================
# Run this script on your fresh Ubuntu/Debian VPS to setup KubeEZ.

set -e

echo "🚀 Starting KubeEZ Setup..."

# 1. Install Docker & Docker Compose
if ! command -v docker &> /dev/null; then
    echo "Installing Docker..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    rm get-docker.sh
    echo "✓ Docker Installed"
else
    echo "✓ Docker already installed"
fi

# 2. Install Git
sudo apt-get update
sudo apt-get install -y git

# 3. Instructions
echo ""
echo "=========================================="
echo "✅ dependency installation complete!"
echo "=========================================="
echo ""
echo "Now run these commands to launch (see DEPLOY.md):"
echo ""
echo "  1. git clone https://github.com/ckmine11/Universal-K8s-Installer.git && cd Universal-K8s-Installer"
echo "  2. bash deploy.sh      # makes .env with a fresh APP_SECRET and starts the production stack"
echo ""
echo "Then open http://<this server's address> and put it behind HTTPS (CLOUDFLARE_SETUP.md)."
echo "=========================================="
