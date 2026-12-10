# KubeEZ Troubleshooting

*Version 2.3.0 · December 2026.* When something fails, KubeEZ shows the reason and a fix on screen, and the job log has the details. This page collects the common cases and where to look. The console's own version is under **Help → Docs → Troubleshooting**.

---

## 1. Where to look first

| What | Where |
|---|---|
| A failed install, upgrade, restore or add-on job | The job's live log in the console — the last lines say why, often with a **FIX** line |
| The KubeEZ server | `docker compose logs -f backend` (add `-f docker-compose.prod.yml` in production) |
| Is the server up? | `GET /api/health` → `{"status":"healthy",…}` |
| What happened, by whom | **Compliance → Audit trail** |
| A cluster's own state | The cluster's **Explorer**, or `kubectl` with the downloaded kubeconfig |

---

## 2. The KubeEZ server

| Symptom | Cause | Fix |
|---|---|---|
| Backend restarts in a loop; log says `APP_SECRET is the shipped placeholder or shorter than 32 characters` | Production refuses a weak secret | Set `APP_SECRET=$(openssl rand -hex 32)` in `.env`, then `up -d backend`. |
| `Bind for 0.0.0.0:80 failed` / `port is already allocated` | Another program uses the port | Stop it, or change the left side of `ports:` in the compose file; on a shared server see [MULTI_SITE_SETUP.md](MULTI_SITE_SETUP.md). |
| Console shows "Bad gateway" or a Cloudflare error page | The backend is down or still starting | `docker compose ps` (wait for `healthy`, up to ~40 s) and the backend log. |
| Sign-in works, then you are signed out at once | Browser blocks the cookie, or the site is opened over plain HTTP in production | Use the https address in `KUBEEZ_PUBLIC_URL`; add other addresses to `ALLOWED_ORIGINS`. |
| Imported cluster actions fail with `EACCES … chown` or `EPERM` | The backend container lacks a power its sandbox needs (a custom compose file or Kubernetes manifest) | Give it `CHOWN, SETUID, SETGID, KILL, DAC_OVERRIDE` as in `docker-compose.prod.yml`, and run it as root inside the container. |
| A setting in `.env` has no effect | The compose file passes only the variables it lists | Check the name in `docker-compose.prod.yml`, then `up -d backend`. |
| Backend does not start; log says `KUBEEZ_MODE="…" is not a mode` | A value KubeEZ does not know (a typo such as `sass`) — it refuses to guess, because a mistyped SaaS server would run without its SaaS protections | `KUBEEZ_MODE=saas` or `KUBEEZ_MODE=selfhosted` (`self-hosted` works too), then `up -d backend`. |
| A script that signs in gets no `token` | Since December 2026 the session token is in the answer only when asked for — the browser uses the httpOnly cookie | Add `"returnToken": true` to the sign-in request (see [API.md](API.md)). |
| Stored passwords "cannot be decrypted" after a move | `APP_SECRET` (or `data/master.key`) changed | Restore the old secret / key file — data encrypted with it cannot be read otherwise. |
| No password-reset emails | Email not set up | Set `SMTP_*` (Gmail needs an App Password); meanwhile an admin resets passwords under Team & Roles, or `node scripts/reset-password.js <user> <password>` in the backend container. |

---

## 3. Reaching servers

| You see | Fix |
|---|---|
| **SSH Connection Refused on `<ip>:22`** | The server has no SSH service (the message shows the exact line). Ubuntu / Debian: `sudo apt-get update && sudo apt-get install -y openssh-server && sudo systemctl enable --now ssh && { command -v ufw >/dev/null && sudo ufw allow ssh \|\| true; }` · Rocky / Alma / RHEL / Fedora: `sudo dnf install -y openssh-server && sudo systemctl enable --now sshd && { command -v firewall-cmd >/dev/null && sudo firewall-cmd --permanent --add-service=ssh && sudo firewall-cmd --reload \|\| true; }` |
| **SSH Handshake Timeout** | Wrong IP, or a firewall drops port 22 — check the IP and the cloud security group / host firewall. |
| Authentication failed | Wrong user, password or key; with a key, paste the **private** key (or import the `.pem` file). |
| `sudo: a password is required` / "Cannot configure passwordless sudo" / "you chose to set that up yourself" | See [SUDO_SETUP.md](SUDO_SETUP.md), or connect as root. |
| **The SSH host key of … has changed** (node check: *The server's identity changed*) | See [SSH host key changed](#ssh-host-key-changed) below. |
| Hosted KubeEZ refuses a private address (10.x, 192.168.x…) | Expected: private servers are reached through a **Gateway Agent** in their network. |
| Gateway Agent **offline** | The machine is off or offline. On Linux: `sudo systemctl status kubeez-agent` and `journalctl -u kubeez-agent -f`. Run the install command again from Gateway Agents (safe to repeat). |
| Agent log: `Connection error: unable to get local issuer certificate` (or `self-signed certificate in certificate chain`), over and over | The network inspects HTTPS (a company proxy or firewall re-signs certificates with its own CA). The computer trusts that CA; an agent installed before December 2026 did not | Run the install command again: the agent now trusts what the computer trusts (`--use-system-ca`). Or ask IT to let the KubeEZ address through without inspection — inspection can read what the agent carries, SSH passwords included. |
| Windows installer: "The task to start at boot did not run (result 0x41303 …)" | A Microsoft Entra ID (Azure AD) account: Windows does not run a boot task without a password for it | Nothing to do — the installer starts the agent at login instead. It runs while you are signed in. |
| Installer: "ERROR: the agent did not start" | The agent exited at once | The installer prints the agent's last log lines, or (when it never ran) the command to start it by hand in the same window and see the error. |
| "This Gateway Agent is too old …" | The agent predates host-key checks and safe sudo passwords | Reinstall it from Gateway Agents (same token). |

### SSH host key changed

On the first connection KubeEZ records each node's SSH **host key** (its identity), per workspace, address and port. When the same address later shows another key, KubeEZ **stops before it sends any password or key** and shows both fingerprints.

- **You reinstalled the server** (or replaced it at the same address): an admin clicks **Trust the new key** in the node check (Admins only; it is in the audit trail as `node.host_key_reset`). The check runs again and records the new key. The API is `POST /api/nodes/host-keys/forget` with `{ "ip", "port" }`.
- **You did not**: do not trust it. Someone may be intercepting the connection (another machine answering on that IP, a compromised router). Check the server's real fingerprint on its console: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`.

Deleting a cluster forgets its nodes' keys (unless another cluster of the workspace uses the same node). Gateway Agents check the key on their side too — an agent installed before December 2026 does not, until it is reinstalled.

---

## 4. Installing a cluster

| You see | Meaning | Fix |
|---|---|---|
| Pre-flight check fails (CPU, memory, OS, ports) | The server does not meet the requirements | Fix what the check lists — see [REAL_INSTALLATION_GUIDE.md](REAL_INSTALLATION_GUIDE.md). |
| **Package Manager Locked** | Another apt / dpkg process runs (often unattended upgrades) | KubeEZ clears stale locks and retries; if it repeats, wait for the update to finish. |
| **DNS/Internet Failure** · **IPv6 Network Unreachable** | The server cannot download packages or images | Check DNS (`/etc/resolv.conf`), outbound HTTPS, a proxy; disable broken IPv6 routes. |
| **CentOS 7 EOL Repository Failure** | CentOS 7 mirrors are gone | KubeEZ switches to the vault mirrors; CentOS 7 works only up to Kubernetes 1.34. |
| **Swap Memory Enabled** | Kubernetes needs swap off | KubeEZ turns it off; if it comes back after reboot, remove the swap line from `/etc/fstab`. |
| **VIP_IN_USE** — "The virtual IP … already answers on the network" | The HA virtual IP is taken | Pick an unused IP outside the DHCP range. |
| **VIP_IS_NODE** / **VIP_NO_INTERFACE** | The virtual IP is a node's own IP, or not in the control-planes' network | Use a free IP in the same subnet as the control-planes. |
| HA works on your LAN but not in a cloud | Clouds block the ARP the virtual IP relies on | Use one control-plane in the cloud. |
| Install stopped midway (network drop, reboot, KubeEZ restart) | — | **Resume installation** on the cluster page; finished steps are skipped. |
| **CNI_DOWNLOAD** | The control-plane could not download the network plugin | Allow outbound HTTPS to raw.githubusercontent.com and the plugin's registry (Calico: quay.io, docker.io · Flannel: ghcr.io), then **Resume**. |
| Worker does not join | Nodes cannot reach each other | Open all traffic between the cluster's nodes (at least 6443, 10250, 2379–2380, the CNI ports — Flannel UDP 8472, Calico TCP 179), then **Resume**. |

---

## 5. Upgrades, backups and restores

| You see | Fix |
|---|---|
| "Safety check found blockers" | Open the report: removed APIs still in use, version skew, disruption budgets that block draining. Fix the listed resources, then retry. |
| Upgrade failed | Usually the cluster still runs the old version — **Retry upgrade**. Otherwise restore the automatic **Before upgrade** snapshot. |
| **INVALID_UPGRADE_PATH** | Kubernetes upgrades go one minor version at a time — upgrade step by step. |
| "Kubernetes is on v1.x, but the network plugin was not upgraded" | The nodes are upgraded; only Calico / Flannel was not. Fix the cause in the log (usually outbound HTTPS from the control-plane to raw.githubusercontent.com or the image registry), then upgrade to the same version again — the nodes are skipped, the network plugin step runs. |
| **CNI_CHECKSUM** — "not the file KubeEZ was built with" | The downloaded Calico / Flannel manifest differs from the pinned one (a proxy that rewrites files, or upstream changed it). Nothing was applied. Check the network path; if upstream really changed, update KubeEZ. |
| **CNI_NOT_READY** | calico-node / kube-flannel did not become ready: `kubectl -n kube-system get pods -o wide` (Calico) or `-n kube-flannel` (Flannel) — image pull blocked, or the pod CIDR overlapping the servers' own network. |
| Restore: "The snapshot is damaged" | Nothing was changed; pick another snapshot or its offsite copy. |
| Recovery: "does not have the IP …" | The new server must use the lost control-plane's IP. |
| Offsite test fails | Endpoint = the address only (no bucket), the bucket exists, keys are right, the region matches. |
| "This node cannot reach …" / "Offsite upload failed" | Uploads run from the control-plane server: it must reach the storage address and port (firewall, routing between networks). Snapshots are still kept on the control-plane. |
| Snapshot name and time differ | Names use the control-plane server's own time zone with its UTC offset (`…-210540-UTC0530.db`); the page shows your time zone. Older names without an offset are read as UTC. |
| `AccessDenied` on port 30833 | Normal: that is the S3 API; the SeaweedFS web UI is on 30834. |

---

## 6. Add-ons and Explorer

| You see | Fix |
|---|---|
| Add-on **Failing** or **Starting** for long | Add-ons → **Manage & logs → Logs**: image pull errors, a pending volume (no StorageClass), a crash. Fix, then **Repair**. |
| A settings change was rolled back | The new settings did not become healthy — the history shows why; change them and try again. |
| "… did not become ready — the pod says: …" | The end is the add-on's own error (pod log or warning event), read before the previous version was put back. Fix that setting / storage / resource and install again. |
| Metrics Server: "kubelet certificates" | kubeadm kubelets use self-signed certificates: turn off **Verify kubelet certificates** in its settings. |
| Security: "Scanner is not working" | The Trivy Operator was removed or has no ready pod — Add-ons → Trivy Operator → **Repair**. "Scan pods could not start": free CPU / memory, set *Scans at the same time* to 1, let the nodes reach ghcr.io / mirror.gcr.io. |
| Security: "Image scans are failing … cannot download Trivy's vulnerability database from mirror.gcr.io" | Every scan pod downloads the CVE database; the nodes cannot reach it ("tls: internal error" = TLS inspection / proxy). Allow HTTPS to mirror.gcr.io, or Trivy Operator → Settings → **Vulnerability database from** = ghcr.io or your own mirror (with aquasec/trivy-db:2 and aquasec/trivy-java-db:1). |
| Security: "The KubeEZ database server is not ready: …" | The reason is from its log (download error, proxy, certificate, file). Security → **Test the network** finds the settings that work and applies them. |
| Security shows 0 vulnerabilities | Only safe when the box says *Scanner is working* and an image scan happened. |
| Explorer does not open | Install it from the cluster's Explorer tab; behind a Gateway Agent, reinstall the agent with the same command; a proxy in front of KubeEZ must pass WebSockets. |
| Terminal disconnects at once | Same as above: WebSocket `Upgrade` headers must reach KubeEZ. |

---

## 7. Apps, delivery and GitOps

| You see | Meaning / fix |
|---|---|
| **423** Change freeze | A freeze covers the cluster. Wait, or an admin overrides with a reason. |
| **428** Needs approval | The action is protected (or the environment is). A second person approves on **Approvals**; then it runs. |
| **402** "part of the Pro plan" | The workspace plan lacks the feature — Plans page (self-hosted: a license, see [LICENSING_GUIDE.md](LICENSING_GUIDE.md)). |
| **403** "… is turned off" | An admin turned the feature off (Features), or the server's `KUBEEZ_FEATURES` did. |
| "Helm is not installed on the control-plane yet" | Install any add-on once (it installs Helm), then retry. |
| App deploy "… was not deployed — the pod says: …" | The end is the pod's own reason (crash + last log line, image pull error, not schedulable); **What the pods said** has the logs and events. Fix the values / image / resources and deploy again — the previous revision was put back. |
| Release stuck in **pending-install / pending-upgrade** | A Helm operation was cut off. Roll back to the last good revision (history), then upgrade again. |
| "… is the KubeEZ add-on …" (409) | That release belongs to an add-on: change it under Add-ons → Manage & logs. |
| Deploy "Blocked by the CVE policy" | Fix the image, or an admin deploys anyway with a reason. |
| Deploy "Blocked by the image signature policy" | Sign the image with `cosign sign --key`, add `cosign.pub` under Delivery → Signing keys; private registries need a login under Registries. With no keys at all, every image fails. |
| CI webhook **401** / **403** | 401: the token is unknown, expired or revoked. 403: it may not set that value, the environment is protected, or it was not made for previews. |
| Chat: "This chat may not deploy anything" | An admin allows apps under Delivery → **Deploy from chat**, and ChatOps is on for the channel (AI settings). |
| Promotion PR: "GitHub / GitLab / Bitbucket said 401 / 403" | The token lacks access to the repository (scopes: GitHub Contents + Pull requests; GitLab `api`; Bitbucket repository + pull requests write). |
| "already has these values — nothing to promote" | The file already has the values; nothing to do. |
| Drift: "not checked" | `helm get manifest` failed for that release, or the control-plane has no `diff` program. |
| GitOps "Argo CD / Flux is not installed" | Install the add-on first. |
| GitOps app **Failed**: "app path does not exist" | Wrong folder. Remove the app and create it again — **Find folders to deploy** lists the folders that work. |
| GitOps app stays **Progressing** | Read the reason. Usually a LoadBalancer Service waiting for an external IP: install MetalLB, or `kubectl port-forward`. |
| Find folders: "type the path for this one" | Only GitHub and GitLab are read; for other hosts type the folder. GitHub busy (rate limit): wait, or the server admin sets `KUBEEZ_GITHUB_TOKEN`. |

---

## 8. Still stuck?

Collect the error message, the last 50 lines of the job log and `docker compose logs --tail 200 backend`, and send them to your KubeEZ support contact (or open a GitHub issue without any secrets in it).
