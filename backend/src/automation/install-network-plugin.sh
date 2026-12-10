#!/bin/bash

# KubeEZ - Network plugin (CNI): Calico or Flannel, for any Kubernetes version
#
#   install-network-plugin.sh <calico|flannel> <pod-cidr> [k8s-version] [install|upgrade]
#   install-network-plugin.sh auto <pod-cidr> <k8s-version> upgrade     (find the plugin the cluster runs)
#
# install: puts the plugin on a new cluster (nothing happens when one already runs).
# upgrade: after a Kubernetes upgrade — brings the plugin to the version made for the
#          cluster's (new) Kubernetes version. Calico moves one release at a time,
#          waiting for each to roll out, so a cluster on an old Calico gets there safely.
#
# Every manifest is pinned and checked against its SHA-256 before it is applied: a
# changed file upstream is refused, never applied to the cluster.
# Failures end with:  KUBEEZ_FAIL|CODE|reason|fix   (shown on the failure screen)

set -o pipefail

PLUGIN=${1:-"calico"}
POD_CIDR=${2:-"10.244.0.0/16"}
K8S_VERSION=${3:-""}
MODE=${4:-"install"}
export KUBECONFIG="/etc/kubernetes/admin.conf"
WORK=$(mktemp -d /tmp/kubeez-cni.XXXXXX)
trap 'rm -rf "$WORK"' EXIT

fail() { echo "KUBEEZ_FAIL|$1|$(printf '%s' "$2" | tr '|\n' '/ ')|$(printf '%s' "$3" | tr '|\n' '/ ')"; exit 1; }

# ── The versions ──────────────────────────────────────────────────────────────
# Calico is tested against a few Kubernetes versions per release (docs.tigera.io →
# Calico <version> → Requirements). Each Kubernetes minor gets the newest Calico
# tested with it; a Kubernetes upgrade (one minor at a time) then needs at most one
# Calico release more — and the Calico already running is tested with the new
# Kubernetes too, so the cluster keeps its network in between.
#   Calico 3.28: 1.27–1.30   3.29: 1.29–1.32   3.30: 1.31–1.35
#   Calico 3.31: 1.32–1.35   3.32: 1.34–1.36   3.33: 1.35–1.37
CALICO_CHAIN="v3.28.5 v3.29.7 v3.30.7 v3.31.7 v3.32.4 v3.33.1"   # oldest → newest, one per release
CALICO_TESTED_UP_TO=37
calico_sha() {
    case "$1" in
        v3.28.5) echo 206678e7adb2e931bb97385300c408490635616f371941d68468207d6e0f9713 ;;
        v3.29.7) echo b200cb3c2c7341717abe98e4acc80a13117bcd2c9c46ad46e8c209c5753f0b2f ;;
        v3.30.7) echo ed105288f27c7ba4cae143bcaa3f6425f02d84fa94a4786cc8e3d371412c1a36 ;;
        v3.31.7) echo d6d8a489a4ed8e5b8efd8b339047b496ca657b55ee2e3618e791507b0a853e8d ;;
        v3.32.4) echo 9c85665dd77049c4dcb43f02a71d3b96e6fbf4b2e1a24fe7d9ff81ac491b076b ;;
        v3.33.1) echo 3368e62807b949438842e31f46c9b6df741731b4c755d0a622dd062b2cb20495 ;;
    esac
}
calico_for_minor() {
    local m="$1"
    if   [ "$m" -le 28 ]; then echo v3.28.5
    elif [ "$m" -le 30 ]; then echo v3.29.7
    elif [ "$m" -le 31 ]; then echo v3.30.7
    elif [ "$m" -le 33 ]; then echo v3.31.7
    elif [ "$m" -le 34 ]; then echo v3.32.4
    else echo v3.33.1; fi
}
# Flannel runs on every Kubernetes version KubeEZ installs; pinned like Calico.
FLANNEL_VERSION=v0.28.11
FLANNEL_SHA=ce933683a1bcb3c128f6530ab35a4938e997dbbedb79aca962add63189330fb3
FLANNEL_URL="https://raw.githubusercontent.com/flannel-io/flannel/$FLANNEL_VERSION/Documentation/kube-flannel.yml"

minor_of() { echo "$1" | sed -E 's/^v?1\.([0-9]+).*/\1/'; }
release_minor() { echo "$1" | sed -E 's/^v3\.([0-9]+)\..*/\1/'; }

# fetch <url> <sha256> <file>: download and check — refuses a file that changed upstream
fetch() {
    local url="$1" sha="$2" out="$3" got i ok=""
    # any failure retried (curl's own --retry skips some, e.g. an empty reply from a proxy)
    for i in 1 2 3 4 5; do
        if curl -fsSL --connect-timeout 20 --max-time 300 "$url" -o "$out" && [ -s "$out" ]; then ok=1; break; fi
        [ "$i" -lt 5 ] && { echo "  download attempt $i failed — retrying in $((i * 3))s"; sleep $((i * 3)); }
    done
    [ -n "$ok" ] || fail CNI_DOWNLOAD "Could not download the network plugin manifest from $url." "The control-plane needs outbound HTTPS to raw.githubusercontent.com (and to the image registries: quay.io / docker.io for Calico, ghcr.io for Flannel). Check DNS, firewall and proxy, then retry."
    got=$(sha256sum "$out" | cut -c1-64)
    [ "$got" = "$sha" ] || fail CNI_CHECKSUM "The network plugin manifest from $url is not the file KubeEZ was built with (SHA-256 $got, expected $sha) — it was not applied." "Something between this server and GitHub changed the file (a proxy?), or upstream replaced it. Check the network; if upstream really changed, update KubeEZ."
}

apply_manifest() {
    # server-side: Calico's CRDs are too big for the client-side "last applied" annotation
    kubectl apply --server-side --force-conflicts -f "$1" >"$WORK/apply.log" 2>&1 || {
        tail -15 "$WORK/apply.log"
        fail CNI_APPLY "kubectl could not apply the network plugin: $(tail -1 "$WORK/apply.log")" "Check that the API server is healthy (kubectl get --raw /readyz), then retry."
    }
    grep -vE 'serverside-applied|configured|created|unchanged' "$WORK/apply.log" | head -5
}

wait_rollout() {   # <namespace> <kind/name> <seconds>
    kubectl -n "$1" rollout status "$2" --timeout="${3}s" \
        || fail CNI_NOT_READY "The network plugin ($2) did not become ready in ${3}s." "kubectl -n $1 get pods -o wide, and the logs of a pod that is not ready (image pull? the pod CIDR $POD_CIDR overlapping the servers' network?)."
}

untaint() {
    # Single-node clusters: CoreDNS and the plugin's controllers must be able to run on the
    # control-plane — before waiting for them
    kubectl taint nodes --all node-role.kubernetes.io/control-plane- >/dev/null 2>&1 || true
    kubectl taint nodes --all node-role.kubernetes.io/master- >/dev/null 2>&1 || true
}
after_apply() {
    # a new cluster: this kubelet picks the network up at once
    [ "$MODE" = install ] && systemctl restart kubelet 2>/dev/null || true
}

calico_running() {   # the release that runs now (v3.28.0, …) or nothing
    kubectl -n kube-system get ds calico-node -o jsonpath='{.spec.template.spec.containers[?(@.name=="calico-node")].image}' 2>/dev/null | sed -nE 's/.*:(v3\.[0-9]+\.[0-9]+).*/\1/p'
}
flannel_running() {
    kubectl -n kube-flannel get ds kube-flannel-ds -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null | sed -nE 's/.*:(v[0-9.]+).*/\1/p'
}

apply_calico() {   # <release>
    local v="$1" f="$WORK/calico-$1.yaml"
    echo "Calico $v: downloading and checking the manifest..."
    fetch "https://raw.githubusercontent.com/projectcalico/calico/$v/manifests/calico.yaml" "$(calico_sha "$v")" "$f"
    # The pod network KubeEZ gave kubeadm (only read when Calico makes its first IP pool)
    sed -i 's|# - name: CALICO_IPV4POOL_CIDR|- name: CALICO_IPV4POOL_CIDR|' "$f"
    sed -i 's|#   value: "192.168.0.0/16"|  value: "'"$POD_CIDR"'"|' "$f"
    apply_manifest "$f"
    after_apply
    wait_rollout kube-system ds/calico-node 900
    wait_rollout kube-system deploy/calico-kube-controllers 600
    echo "✓ Calico $v is running on every node"
}

apply_flannel() {
    local f="$WORK/kube-flannel.yml"
    echo "Flannel $FLANNEL_VERSION: downloading and checking the manifest..."
    fetch "$FLANNEL_URL" "$FLANNEL_SHA" "$f"
    sed -i "s|10.244.0.0/16|$POD_CIDR|g" "$f"
    # Very old Flannel ran in kube-system: two copies would fight over the node network
    if kubectl -n kube-system get ds kube-flannel-ds >/dev/null 2>&1; then
        echo "Removing the old Flannel in kube-system (the new one runs in kube-flannel)..."
        kubectl -n kube-system delete ds kube-flannel-ds --wait=true >/dev/null 2>&1 || true
    fi
    apply_manifest "$f"
    after_apply
    wait_rollout kube-flannel ds/kube-flannel-ds 600
    echo "✓ Flannel $FLANNEL_VERSION is running on every node"
}

# ── Which Calico for this Kubernetes ─────────────────────────────────────────
# no version given: the API server's own (not kubectl's)
K8S_MINOR=$(minor_of "${K8S_VERSION:-$(kubectl get --raw /version 2>/dev/null | grep -oE '"gitVersion": *"v1\.[0-9]+' | grep -oE '1\.[0-9]+')}")
case "$K8S_MINOR" in ''|*[!0-9]*) K8S_MINOR=$CALICO_TESTED_UP_TO ;; esac
CALICO_TARGET=$(calico_for_minor "$K8S_MINOR")
if [ "$K8S_MINOR" -gt "$CALICO_TESTED_UP_TO" ]; then
    echo "⚠️  Kubernetes 1.$K8S_MINOR is newer than the Calico releases this KubeEZ knows (tested up to 1.$CALICO_TESTED_UP_TO): using Calico $CALICO_TARGET, the newest. Update KubeEZ for a Calico tested with 1.$K8S_MINOR."
fi

if [ "$PLUGIN" = "auto" ]; then
    if kubectl -n kube-system get ds calico-node >/dev/null 2>&1; then PLUGIN=calico
    elif kubectl -n kube-flannel get ds kube-flannel-ds >/dev/null 2>&1 || kubectl -n kube-system get ds kube-flannel-ds >/dev/null 2>&1; then PLUGIN=flannel
    else echo "No Calico or Flannel found in the cluster — nothing to upgrade."; exit 0; fi
fi

echo "========================================="
echo "Network plugin: $PLUGIN ($MODE) · Kubernetes 1.$K8S_MINOR · pod CIDR $POD_CIDR"
[ "$PLUGIN" = calico ] && echo "Calico for Kubernetes 1.$K8S_MINOR: $CALICO_TARGET"
[ "$PLUGIN" = flannel ] && echo "Flannel: $FLANNEL_VERSION"
echo "========================================="

case "$PLUGIN" in calico|flannel) ;; *) fail CNI_UNKNOWN "Unknown network plugin '$PLUGIN'." "Use calico or flannel." ;; esac

# ── install ───────────────────────────────────────────────────────────────────
if [ "$MODE" = "install" ]; then
    if kubectl -n kube-system get ds calico-node >/dev/null 2>&1 || kubectl -n kube-flannel get ds kube-flannel-ds >/dev/null 2>&1; then
        echo "A network plugin already runs in this cluster — nothing to install (a Kubernetes upgrade keeps it up to date)."
        exit 0
    fi
    untaint
    if [ "$PLUGIN" = calico ]; then apply_calico "$CALICO_TARGET"; else apply_flannel; fi
    echo "Network plugin status:"
    kubectl get pods -A -o wide 2>/dev/null | grep -E "calico|flannel" || true
    echo "========================================="
    echo "Network plugin installation complete!"
    echo "========================================="
    exit 0
fi

[ "$MODE" = "upgrade" ] || fail CNI_MODE "Unknown mode '$MODE'." "Use install or upgrade."

# ── upgrade ───────────────────────────────────────────────────────────────────
if [ "$PLUGIN" = flannel ]; then
    NOW=$(flannel_running)
    if [ "$NOW" = "$FLANNEL_VERSION" ]; then echo "✓ Flannel $NOW is already current"; exit 0; fi
    echo "Flannel ${NOW:-?} → $FLANNEL_VERSION"
    apply_flannel
    exit 0
fi

NOW=$(calico_running)
[ -n "$NOW" ] || fail CNI_NOT_FOUND "Calico's calico-node DaemonSet was not found or has no version." "kubectl -n kube-system get ds calico-node — was Calico installed another way (the Tigera operator)? Then upgrade it with its own tooling."
NOW_R=$(release_minor "$NOW"); TARGET_R=$(release_minor "$CALICO_TARGET")
if [ "$NOW" = "$CALICO_TARGET" ]; then echo "✓ Calico $NOW is already the one for Kubernetes 1.$K8S_MINOR"; exit 0; fi
if [ "$NOW_R" -gt "$TARGET_R" ]; then echo "✓ Calico $NOW is newer than $CALICO_TARGET — kept"; exit 0; fi
# one Calico release at a time: the newest patch of the running release first, then each next one
STEPS=""
for v in $CALICO_CHAIN; do
    r=$(release_minor "$v")
    if [ "$r" -ge "$NOW_R" ] && [ "$r" -le "$TARGET_R" ] && [ "$v" != "$NOW" ]; then STEPS="$STEPS $v"; fi
done
if [ "$NOW_R" -lt "$(release_minor "${CALICO_CHAIN%% *}")" ]; then
    echo "⚠️  Calico $NOW is older than the releases KubeEZ upgrades from — trying ${CALICO_CHAIN%% *} first."
fi
echo "Calico $NOW → $CALICO_TARGET, one release at a time:$STEPS"
for v in $STEPS; do apply_calico "$v"; done
echo "✓ Calico upgraded to $CALICO_TARGET"
