# KubeEZ User Guide

*Version 2.3.0 · December 2026.* This guide walks through KubeEZ task by task. The same guide, with search, is built into the console under **Help → Docs**.

---

## Contents

1. [What KubeEZ is](#1-what-kubeez-is)
2. [Finding your way](#2-finding-your-way)
3. [Your first cluster](#3-your-first-cluster)
4. [Connecting a cluster you already run](#4-connecting-a-cluster-you-already-run)
5. [Day-to-day cluster work](#5-day-to-day-cluster-work)
6. [Add-ons](#6-add-ons)
7. [Backups and recovery](#7-backups-and-recovery)
8. [Auto-healing, incidents and alerts](#8-auto-healing-incidents-and-alerts)
9. [KubeEZ AI](#9-kubeez-ai)
10. [Shipping apps](#10-shipping-apps)
11. [GitOps](#11-gitops)
12. [Security, certificates and metrics](#12-security-certificates-and-metrics)
13. [Team, roles and approvals](#13-team-roles-and-approvals)
14. [Compliance](#14-compliance)
15. [Features and plans](#15-features-and-plans)
16. [When something goes wrong](#16-when-something-goes-wrong)

---

## 1. What KubeEZ is

KubeEZ installs, upgrades, backs up and heals Kubernetes clusters on your own servers, and helps your team ship apps to them — from one web console. It can also take in clusters you already run (EKS, AKS, GKE, k3s, OpenShift and others) without reinstalling them.

Every job shows a live log. When something fails you see the reason and the fix, not a stack trace.

---

## 2. Finding your way

Every page is in the sidebar once, grouped by what you want to do:

| Group | What is there |
|---|---|
| **Home** — Clusters · Incidents · Compliance | Every cluster with health, nodes, version and add-ons; problems auto-healing found; scores, findings, reports and the audit trail. |
| **Cluster · *name*** — Overview · Explorer · Apps · GitOps · Security · Certificates · Delivery metrics · Add-ons · Backups | The sections of the cluster you opened last, one click each. Click the heading to switch to another cluster on the same section. A number on **Security** counts critical vulnerabilities you have not seen yet; on **Certificates**, certificate problems you have not seen (red: expired or failing, amber: expiring within 14 days). Opening the tab clears it; a new problem — or a certificate getting worse — brings it back. Hover for the total. Seen is per person; the numbers come from the last check, refreshed every 15 minutes. |
| **Add & connect** — Deploy new cluster · Existing clusters · Gateway agents | The install wizard; clusters you already run (with tabs for adding one, its connection agents and setup guides); agents that reach servers in a private network. |
| **AI** | Ask AI, Fleet, Create YAML, Advisor, What changed, AI settings. |
| **Workspace** — Delivery settings · Team & Roles · Approvals · Alerts · Settings · Features | How your team ships apps, and workspace administration. |
| **Help** — Docs · Plans | The built-in guide and what each plan includes. |

The arrow next to a group heading folds it (remembered in this browser); a folded group still shows the page you are on. On a phone the cluster's sections are also tabs at the top of the cluster page.

Press **Ctrl + K** (**⌘K** on a Mac) anywhere to jump to a cluster, a page or **a tab of any cluster** — type several words to narrow it ("prod security" → *k8s-prod › Security*). What you opened last is listed first (**Recent**); actions include **Today's focus** and switching the theme. The bell in the top bar shows open incidents. The sun / moon button switches between the light **Zen** theme and the **Dark** theme; the **palette** button next to it opens **Appearance** — the theme and an **accent colour** (Default, Ocean, Teal, Fuchsia, Sunset) for buttons, links and highlights. Status colours (green, amber, red) never change. Both are saved in this browser.

**On a phone** a bar at the bottom holds what you use most: **Clusters**, the cluster you opened last, **Search** (the same as Ctrl + K), **Incidents** (with the open count) and **Menu** (the full sidebar). Every page fits the screen width; wide tables scroll sideways inside their card.

---

## 3. Your first cluster

### What the servers need

| | |
|---|---|
| OS | Ubuntu 22.04 / 24.04, Debian 12, Rocky Linux 9, AlmaLinux 9, Fedora, Amazon Linux 2023, RHEL 8 / 9 (CentOS 7 / RHEL 7 up to Kubernetes 1.34) |
| Control plane | 2 vCPU, 4 GB RAM recommended |
| Workers | 2 vCPU, 2 GB RAM minimum |
| Disk | 20 GB or more (2 GB free on `/var` for upgrades) |
| Network | Outbound HTTPS; servers reach each other on 6443, 10250 and 30000–32767 |
| Login | root or a sudo user over SSH (port 22) |

On the hosted edition, servers in a private network are reached through a **Gateway Agent**: Add & connect → Gateway agents → **Generate Token** → run the one-line installer on any machine in that network (Linux, macOS or Windows). It connects out, so you open no firewall ports.

- **Linux:** a systemd service (with `sudo`: starts at boot; without: a user service), otherwise a background process with a cron watchdog. **macOS:** a launchd agent, with the same fallback. **Windows:** a scheduled task — run as Administrator it starts at boot; for a Microsoft Entra ID (work) account Windows does not allow that, and the installer starts it at login instead. Run it in a normal PowerShell to start at login.
- The installer only says **SUCCESS** when the agent is still running a few seconds later; otherwise it shows the agent's log, or the command to run it by hand and see why.
- On a company network that inspects HTTPS, the agent trusts the certificates the computer trusts. Ask IT to exempt the KubeEZ address if you can: inspection can read what the agent carries.
- Running the command again is safe (it replaces the agent, same token). Do it after a KubeEZ update that changes the agent.
- Treat the install command like a password: it contains the agent's token. If it leaks, generate a new token and remove the old agent.

### Deploy

1. **Deploy new cluster** in the sidebar.
2. Add control-plane and worker servers (IP, SSH user, password or key — you can import a key file). KubeEZ checks each one: connection, OS, CPU, memory, ports.
   - **SSH host key:** the first check records each server's identity. If a server later shows another key, KubeEZ stops before sending your password and shows both keys. Reinstalled it? An admin clicks **Trust the new key**. If not, check the network first — someone may be intercepting.
   - **A login other than root:** the wizard asks **Let KubeEZ set up sudo for &lt;user&gt;**. KubeEZ then adds `/etc/sudoers.d/kubeez-<user>` (sudo without a password), using your password on sudo's input — never in a command line — and removes it when you delete the cluster. Untick it to set sudo up yourself ([SUDO_SETUP.md](SUDO_SETUP.md)).
3. Pick the Kubernetes version (1.27 – 1.37) and the network plugin (Flannel or Calico). The network plugin follows the Kubernetes version: Calico gets the release Calico tests with it (1.27–1.28 → 3.28, 1.29–1.30 → 3.29, 1.31 → 3.30, 1.32–1.33 → 3.31, 1.34 → 3.32, 1.35–1.37 → 3.33), Flannel v0.28.11 runs on all of them; every manifest is pinned and SHA-256 checked. An upgrade brings the plugin along after the nodes (Calico one release at a time).
4. Choose add-ons. Nginx Ingress and the KubeEZ Explorer are selected for you; **Customize** changes an add-on's settings before install.
5. Review and start. If a step fails, the screen says why, with **Auto-Fix & Resume** where possible.

**High availability:** with 2 or more control-planes, enter a free **virtual IP** in their network. kube-vip moves it to another control-plane within seconds if one dies. Use **3 control-planes** for real HA.

---

## 4. Connecting a cluster you already run

Sidebar → **Existing clusters → Add existing cluster**. Pick where it runs and the provider, choose the access, then run the command shown wherever `kubectl` already works for that cluster.

| Way in | When to use it |
|---|---|
| **KubeEZ agent** (recommended) | A small agent in `kubeez-system` connects out over HTTPS. Works for private endpoints, firewalls and on-prem behind NAT. |
| **Connect command** | A script creates KubeEZ's own ServiceAccount and sends only the API address, CA and its token. Your cloud CLI login never leaves your machine. |
| **Paste a kubeconfig** | Used once to create KubeEZ's own login, then forgotten. |

**Read-only** (default) watches, alerts and advises and never reads Secrets. **Full manage** also installs add-ons, runs fixes and backups, applies YAML and opens the terminal. With a cloud account (EKS, AKS, GKE, OKE, DOKS, LKE) KubeEZ also resizes node pools and upgrades Kubernetes. On-prem clusters can get **SSH** for etcd snapshots, upgrades and node shells (kubeadm).

---

## 5. Day-to-day cluster work

Open a cluster. The buttons at the top act on the whole cluster; the tabs hold the details.

| Tab | |
|---|---|
| Overview | Cluster Pulse (live map of nodes and pods, the weather, the heartbeat line), Today's focus, health score, Change timeline (Pro), version, nodes |
| Explorer | Every resource, YAML, logs, events, topology, timeline |
| Apps | Helm releases and day-2 operations (see [Shipping apps](#10-shipping-apps)) |
| GitOps | Argo CD and Flux apps |
| Security · Certificates | Trivy scanner status, what to fix first, vulnerabilities, misconfigurations, RBAC, secrets — with fixes and CSV / PDF download; cert-manager certificates |
| Delivery | DORA metrics |
| Add-ons | Logins, health, logs, settings, updates |
| Backups | Snapshots, offsite, volumes, recovery |

- **Kubeconfig:** admins get the admin kubeconfig; everyone else gets their own 24-hour kubeconfig that can do exactly what their role allows.
- **Terminal:** a cluster terminal (kubectl, helm) and a shell per node. Access can be time-limited and is recorded.
- **Scale:** add workers. **Upgrade:** one minor version at a time, to its newest patch (or a newer patch of the version you run), after a safety check (removed APIs, version skew, disruption budgets) and an automatic etcd snapshot; then the network plugin is brought to the version for the new Kubernetes. New Kubernetes versions and patches are found upstream every 12 hours: they appear in the wizard and under Upgrade, in the top bar's ✦ menu, and as an alert once per version.
- **Resume:** a stopped install continues; finished steps are skipped.
- **Remove:** removes the cluster from KubeEZ only — the cluster keeps running.

---

### The Overview: Pulse, Today's focus, Change timeline

**Cluster Pulse** (top of the Overview, every plan) — the cluster at a glance, refreshed every 15 seconds:
- **The weather** sums it up: ☀️ **Clear** (all fine), ⛅ **Cloudy** (watch it: a node above 90 % CPU or memory, pods starting, critical vulnerabilities), 🌧️ **Rain** (pods crashing or an open incident), ⛈️ **Storm** (a node not ready, or 3+ open incidents). The line under it says why.
- **Running · Starting · Crashing · Restarts** — the pod counts.
- **The heartbeat line** — the nodes' average CPU (blue) and memory (pink) while the page is open; hover for the values at a time. Needs metrics-server (Add-ons).
- **The node bay** — pick a node at the top (the one with the most trouble opens first; **Waiting for a node** lists pods no node could take). The node is drawn as a bay:
  - **Capacity** along the top — CPU, memory and pods in use (n / the node's pod limit). The white tick on the CPU and memory bars is what the pods *requested*.
  - **A slot per pod**, named after its app, with its state (green Running, amber Starting, red Crashing), a 🔥 **CVE** chip when its image has critical vulnerabilities and its restarts. Pods that ask for a lot of CPU or memory get a wider slot.
  - **Needs a look**, the namespace list and **Find a pod** narrow the slots.
- **Pods panel** (right of the bay; below it on a phone) — the node's pods, **most at risk first**, with a risk chip (Critical, High, Medium, Low). Click one (or its slot) for its status, owner, restarts, age, CPU and memory requests, images, the **risk score** and a box saying what to do, with **Logs & events** and, for vulnerable images, **Fix the image**. The risk score adds up the pod's state (crashing 70, starting 30), restarts (2 each, up to 25), critical vulnerabilities in its images (15 each, up to 30) and missing resource requests (10).

**Today's focus** (every plan) — the few things to do first, from every tab: nodes down and crashing pods (live), open incidents, critical vulnerabilities (and how many an update fixes), certificates expiring or failing, serious Explorer findings, and a waiting Kubernetes upgrade (amber when your version is out of support). Red **Now** first, then amber **Soon**, blue **Plan**; the top 3 are shown. **Fix it** opens the place where it is fixed. Vulnerabilities count once the Security tab (or the 15-minute badge check) has read the cluster.

**Change timeline** (Pro) — "what changed?", newest first, grouped by day, for 24 h, 72 h or 7 days: changes made in KubeEZ and who made them (deploys, upgrades, scans, settings — shown to roles that may read the audit trail: admin, auditor), incidents and when they were resolved, Kubernetes warning events (back-offs, failed mounts, evictions — Kubernetes keeps these about an hour) and days when critical vulnerabilities went up or down. Click a kind to hide it. Something broke? Look at what changed just before.

Members limited to some namespaces see only their pods, events and incidents in all three.

### Every tab in the same "bay" look

Apps, GitOps, Security, Certificates, Delivery metrics and Add-ons start the same way as the Overview:
- **A header with status lights** — green (all fine), amber (watch it) or red (something is broken), and what it is ("2 failed", "1 expiring soon", "All in sync").
- **Numbers along the top**, like a bay's capacity — e.g. *Releases deployed 6 / 6 · 100 %*, *Certificates valid*, *Add-ons healthy*, *Apps in sync*.
- **A slot per item** — a Helm release, a GitOps app, an image, a certificate, a workload, an add-on — with its state (green, blue working, amber, red) and chips (revision, drift, days left, fixable CVEs, pods ready, updates). **All / Needs a look**, the tab's own filters (Add-ons, Argo CD / Flux, Has a fix, Installed, Updates) and **Find** narrow it.
- **Click a slot** and the tab jumps to that item in its detailed list below (it lights up for a moment) — where its history, values, logs and actions (Upgrade, Sync now, Renew now, Settings, Repair …) are. On Security, an image slot opens the Images list filtered to that image.

Backups and the Explorer use the same surfaces.

---

## 6. Add-ons

29 add-ons: Nginx Ingress, Prometheus + Grafana, Kubernetes Dashboard, cert-manager, Longhorn, Argo CD, S3 (SeaweedFS), Velero, KubeEZ Explorer, Metrics Server, MetalLB, Loki, Sealed Secrets, External Secrets, Argo Rollouts, KEDA, Kyverno, NFS storage, volume snapshots, Elasticsearch + Kibana, Fluentd, Fluent Bit, Harbor, Flux CD, Jenkins, Vault, OPA Gatekeeper, Falco and Trivy Operator.

- **Access & logins** shows addresses, users and passwords (admins and operators only).
- **Manage & logs**: health, logs, repair, reinstall, uninstall.
- **Settings**: a form for each add-on (and advanced Helm values on Pro), with a preview, history and automatic rollback.
- **Updates**: new versions are found every 12 hours and announced; nothing updates until you choose.
- **When an add-on does not become ready**, KubeEZ reads why from its pods (log lines of the pods that are not ready, warning events) and puts it in the error — "… the pod says: …" — before it puts the previous version back, so the reason is not lost.
- **Metrics Server**: keep **Verify kubelet certificates** off on kubeadm clusters (KubeEZ's own included) — their kubelets use self-signed certificates. KubeEZ checks this before installing and tells you.

---

## 7. Backups and recovery

All in the cluster's **Backups** tab (Pro).

| | |
|---|---|
| **Cluster snapshots** | etcd snapshots: **Backup Now**, plus automatically before every upgrade and every restore. Verified when taken (etcd check + checksum); **Verify** again any time. Kept 45 days, the newest always. A restore first previews what it changes, takes a safety snapshot, rolls back by itself if the cluster does not come back, and can be undone (HA clusters too). |
| **Volume backups** | Velero backups of the data inside volumes (databases, uploads) with the namespace's objects, on demand or daily; restore what is missing, as a copy, or replace. |
| **Offsite backups** | Encrypted copies (AES-256, a recovery key you hold) of every snapshot to any S3 (AWS, R2, B2, Wasabi, MinIO). |
| **Disaster recovery** | Rebuild a lost control-plane from the offsite backup on a new server with the same IP. |
| **Config backups** | KubeEZ's own data, daily. |

**A good routine:** connect offsite storage first (Backups → Offsite Backup → **Test & Connect**, then download the recovery key), take a **Backup Now** before risky changes, and set up Volume Backups for apps that keep data.

**Snapshot names** carry the time they were taken in the control-plane server's own time zone with its UTC offset: `etcd-manual-20261129-210540-UTC0530.db` (IST), `…-073540-UTC-0800.db` (UTC-8). The page shows every time in your own time zone, with the zone named.

**Offsite uploads run from the control-plane server**, so that server must reach the storage. If it cannot, the Backups tab says "This node cannot reach …" and Backup Now warns "Offsite upload failed" — the snapshot is still kept on the control-plane. Fix the address / firewall and **Test** again.

---

## 8. Auto-healing, incidents and alerts

KubeEZ checks nodes, the control plane, certificates, disks, pods, workloads, volume claims and jobs every 1–2 minutes. Known problems are fixed automatically and verified; the rest are explained with evidence. It warns before things break: disk-full forecasts, CPU / memory above 90 % for 15 minutes.

Per problem type you choose **fix**, **alert only** or **off**; **maintenance mode** pauses a cluster.

**Alerts** go to Telegram, Slack, Microsoft Teams, WhatsApp (Twilio), email or webhooks, with routing per channel, quiet hours, cooldown and escalation. Act from the alert: Acknowledge / Mute / Fix now in Telegram, signed links elsewhere. Other alerts: GitOps sync failures, new fixable critical CVEs, Helm drift, failing or expiring certificates, scheduled hibernate problems, agents going offline.

---

## 9. KubeEZ AI

Connect an AI under **AI settings → Connect AI**: **Sign in with OpenRouter** (no key to copy), a cloud API key (OpenAI, Anthropic, Gemini, Groq…), or an offline model on your own machine or network (Ollama, LM Studio, vLLM… — reached through one of your clusters if KubeEZ cannot reach it directly). KubeEZ runs no model of its own and adds no cost.

- **Ask AI** — ask in English, Hindi or Hinglish ("sab theek hai?", "web-2 ka log check karo"). KubeEZ reads the cluster live and the AI answers from that. Fixes are previewed (dry-run) before they run.
- **Explain** on incidents and GitOps apps, **Install Doctor** for failed installs, **What changed**, **Create YAML**, **Fleet**, **Advisor** (security and cost).
- **ChatOps**: the same in a Slack or Telegram channel, after an admin turns it on.
- Secrets are masked before anything goes to the AI. AI access is given per member by an admin.

---

## 10. Shipping apps

### Delivery settings (sidebar → Workspace → Delivery settings)

| | |
|---|---|
| **Environments** | A name for a namespace on a cluster. Per environment: protected, CVE gate, signature policy, auto-rollback. |
| **Chart repositories** | Where apps may be deployed from (https or oci://). |
| **Change freezes** | No changes on the covered clusters until the end time; admins may override with a reason. |
| **Compare & promote** | Values that differ between two environments; promote the chart version and chosen values. |
| **Registries · Signing keys · Cost prices** | Pull secrets, cosign keys, prices for Cost per app. |

### Install or upgrade (cluster → Apps)

1. **Install an app** (or **Upgrade** on a release). Pick the repository, chart, version and values.
2. **Preview changes** — a server-side dry run listing every resource added, changed or removed, plus the CVE and signature checks.
3. **Assess risk** (Pro) — a 0–100 score with its reasons, and the AI's view of what could go wrong and what to check.
4. **Install / Upgrade.** Helm waits for the pods (**Wait up to** 10 minutes by default, 1–30); when it is done you see the revision and the chart's notes.

**When it fails**, KubeEZ reads the pods *before* undoing anything and says why — "the pod says: web-7d9f (web) keeps crashing: panic: DATABASE_URL is not set", "ImagePullBackOff", "cannot be scheduled: Insufficient memory" — with the pods, last log lines and warning events under **What the pods said**; then the previous revision is put back (a failed new install is removed). A release stuck in **pending-…** (an operation was cut off) is unlocked by **Roll back** to the last good revision.

Releases of KubeEZ **add-ons** (ingress-nginx, argocd, flux, trivy-operator…) show an **add-on** badge and are changed under Add-ons → Manage & logs, not here.

**Check drift** (Free) shows what was changed by hand since Helm deployed a release; **Restore** applies the deployed revision again.

### From CI

Delivery → **Deploy tokens** creates a token for one release. Your pipeline calls:

```bash
curl -fsS -X POST https://<your-kubeez>/api/hooks/deploy \
  -H "Authorization: Bearer $KUBEEZ_TOKEN" -H "Content-Type: application/json" \
  -d '{"set": {"image.tag": "'"$GIT_SHA"'"}, "commit": {"sha": "'"$GIT_SHA"'", "time": "'"$(git log -1 --format=%cI)"'"}}'
```

A token made with **Previews too** can also start a **preview environment** per pull request (`POST /api/hooks/preview {"pr": 42, …}`) and remove it when the PR closes (`DELETE`). Previews also expire by themselves (default 72 hours).

### From chat

An admin allows an app for a Slack / Telegram channel (Delivery → **Deploy from chat**). In the chat: `deploy web 1.4.2 to staging`, then the same person replies `confirm 4821` within 5 minutes.

### Guards that always apply

Protected environments need a second person; freezes stop changes; the **CVE gate** and the **image signature gate** (cosign) check every image — on the Apps tab, CI, previews, promotions and chat alike.

### Day-2 operations (cluster → Apps, below the releases)

Hibernate / Wake a namespace (also on a schedule), debug containers, canary rollouts (Argo Rollouts), KEDA autoscaling, app metrics and cost per app.

---

## 11. GitOps

Cluster → **GitOps** lists Argo CD Applications and Flux Kustomizations / HelmReleases with sync, health, revision and drift. **Sync now** and **Refresh** ask the tool to do its own job; KubeEZ never prunes.

- **New app** (Free): from a public https repository, into one namespace — with Argo CD (own AppProject) or Flux (own namespace-only ServiceAccount).
- **Remove** (admins): deletes the app **and everything it deployed** from the cluster — Argo CD / Flux clean up first, the namespace stays. Decline the first question to remove only the app and keep its workloads running.
- **Promote by pull request** (Pro, Delivery page): add a GitHub, GitLab or Bitbucket account, then change values in a YAML file; KubeEZ opens the pull / merge request.

### Deploy an app from Git

1. Install **Argo CD** or **Flux** (Add-ons), then cluster → **GitOps → New app**.
2. Paste the repository (public https), choose Argo CD or Flux.
3. **Find folders to deploy** (GitHub, GitLab): every folder with Kubernetes files, best first — ✓ will deploy, ⚠ deploys with a note, ✗ will fail here, each with the reason (a skaffold / docker-compose folder, a Kustomize component, cluster-wide objects such as Namespaces or CRDs, several namespaces, a chart with Flux, custom resources the cluster lacks, a LoadBalancer Service without MetalLB). Click one to use it. Other hosts: type the folder.
4. Pick the namespace and auto / manual sync → **Create** (manual: **Sync now**).
5. **Synced + Healthy** = running. **OutOfSync**: Git has changes not applied yet. **Progressing**: still starting or waiting (e.g. a LoadBalancer IP). **Degraded**: deployed but not running. **Failed**: Argo CD / Flux could not build or apply it, with its message. **Explain with AI** gives the cause and fix.

An app made with New app lives in KubeEZ, not in Git: to change its repository, folder, revision or namespace, **Remove** it and create it again.

---

## 12. Security, certificates and metrics

### Security (cluster → Security)

The **Trivy Operator** add-on scans inside your cluster — new images within minutes, every image again every 24 hours; KubeEZ turns its reports into a dashboard and only reads.

**Set up once:** Add-ons → Install → **Trivy Operator** (on a small cluster set *Scans at the same time* to 1), wait 10–20 minutes, open Security. Optional (Pro): **New CVE alerts** and a **CVE gate** per environment.

**1. Is the scanner working?** The box at the top answers first, so "0 vulnerabilities" never means "not scanned":

| Box | Meaning | Do |
|---|---|---|
| Scanner is working | Running; version, scans running / waiting / failed, newest scan | Nothing |
| Scanner not installed | No Trivy Operator | Install it |
| Scanner is not working — not running | Removed, or no ready pod; results are old and no longer updated | **Open Add-ons → Trivy Operator → Repair** |
| Image scans are failing: cannot download the vulnerability database | The nodes cannot reach mirror.gcr.io (firewall, proxy, TLS inspection); the same error for ghcr.io = the network | Open HTTPS to them, or copy the database into your own registry (`oras copy ghcr.io/aquasecurity/trivy-db:2 <registry>/aquasec/trivy-db:2`, same for `trivy-java-db:1`) and pick **Your own registry** in Trivy Operator settings |
| Scanning has stopped (few images scanned, nothing for 30+ min) | Trivy does not retry scans that failed earlier | **Repair** Trivy Operator — it restarts and scans every workload again (applying its settings does too) |
| Scan pods could not start / results out of date | No CPU / memory for scan pods, or no access to the vulnerability database | Free resources, set scans at the same time to 1, let nodes reach ghcr.io / mirror.gcr.io |

**2. Summary:** cards (critical, high, CVEs with a fix, images scanned, misconfigured workloads, risky roles, images with secrets) and severity bars. Click a card to open its list.

**3. Find and fix:**

| View | |
|---|---|
| **Fix first** | Start here: the image updates that remove the most critical / high CVEs, with the package upgrades (`golang.org/x/net 0.20.0 → 0.33.0`) and the workloads that run the image |
| Workloads · Images · CVEs | Every CVE with its fixed version, by workload, by image, or one row per CVE (links to NVD / GitHub advisories) |
| Misconfigurations · RBAC | Each failed critical / high check — root user, privileged, no limits, roles with access to secrets or `*` — with Trivy's fix |
| Secrets | Images with passwords / keys inside: where and how many (the secret itself is never read) |

How to fix: **a vulnerable image** → a newer tag (or rebuild on an updated base image) and deploy it; **no fix yet** → wait or use another image; **a misconfiguration** → change the workload as the fix says; **an RBAC risk** → narrow the Role; **a secret in an image** → remove it, rotate it, use a Kubernetes Secret.

**4. Download** (top right): **CSV** for every plan — vulnerabilities (every CVE, not only the first 40 shown), images and their fixes, misconfigurations, RBAC, secrets — for Excel or tickets; a **PDF security report** on Pro for your team or auditor (scanner status, summary, fix first, every critical / high finding with its fix). Members limited to namespaces get only theirs; downloads are in the audit trail.

**On-premises networks.** By default KubeEZ runs its own **database server** in the cluster (`kubeez-trivy-db`): it alone downloads Trivy's CVE database and the scans ask it. Under Trivy Operator → Settings → **Database & network**: **HTTPS proxy** (+ No proxy for), **Company CA certificate** (TLS inspection, "x509 … unknown authority"), **Classic TLS handshake** (firewalls that break the newer handshake — "tls: internal error" while curl on a node works), **Download from the node's network** (pods cannot get out), **your registry** (a copy made with `oras copy`), **delivered by KubeEZ** (the cluster cannot reach the registries — e.g. a firewall breaking TLS 1.3 — but reaches KubeEZ: KubeEZ downloads the database and the cluster loads it from KubeEZ every 12 hours), or **a database file** on your network for air-gapped clusters (`db.tar.gz` from `oras pull ghcr.io/aquasecurity/trivy-db:2`).

**Downloads** (Security → Download): **Excel workbook** — one .xlsx with the sheets Summary (totals, scanner state, change in 7 days), Fix first, Vulnerabilities, Images, Misconfigurations, RBAC and Secrets; worst first, severity in colour, the header row frozen with filters. **Each list** (Vulnerabilities, Images, Misconfigurations, RBAC, Secrets) as **CSV** (every column, for tickets / other tools) or **PDF** (a printable table, Pro). Every download reads the cluster at that moment with **every severity** — critical, high, medium and low (the page lists critical / high one by one). Compliance: CSV or PDF. **PDF report** (Pro) — cover with the totals, a severity bar, the change in 7 days and the contents with page numbers, then numbered sections (fix first, vulnerabilities, images, misconfigurations, RBAC, secrets); tables continue with their header on the next page.

**Not scanned yet**: a workload the Trivy Operator skipped or whose scan failed is never retried by the operator — Scan progress lists it with **Scan this namespace** to retry; if it then shows Failed, the Why column has the reason.

**Node CIS checks** (Trivy settings): Automatic = off when the images are scanned on the nodes (networks that cannot reach the registries — they need the checks bundle from mirror.gcr.io and the node-collector image from ghcr.io and only fail there). The Compliance page checks CIS with kube-bench either way.

**Scan progress** (live): every scan job with its workload, node, run time and why it waits or failed; workloads not scanned yet; results of the last 3 hours with their critical / high count. Every 5 s while scans run.

**Trend**: critical / high per day (30 / 90 / 365 days) and the change in 7 / 30 days, recorded by KubeEZ once a day.

**Kubernetes compliance** (Pro): the Trivy Operator's NSA / CISA, Pod Security Standards and CIS reports — score per framework, every control, CSV.

**Vulnerable image policy** (Pro, needs the Kyverno add-on): Audit or Enforce; Kyverno reports or refuses a Deployment / StatefulSet / DaemonSet / pod that brings in an image with critical (or high) vulnerabilities with a fix. KubeEZ keeps the image list current every hour. Running workloads keep running and restarting — only newly introduced images are checked. Accepted images can be allowed.

**Weekly security report** (Pro): weekday + hour (server time), sent to the alert channels; "Send one now" to try it.

**Scan now** (Security page, operators and admins): scans run by themselves (new workloads within minutes, every image every 24 hours); Scan now starts a round yourself for the whole cluster or one namespace — the current reports there are removed, the old scan jobs cleared and the Trivy Operator restarted, and new results arrive in 5–15 minutes (the page refreshes itself). Download a CSV / PDF first if you need the old results. The **How it works** box on the page explains the whole flow.

**Test the network** (Security page, operators and admins): two short-lived pods (pod and node network) try mirror.gcr.io, ghcr.io (and yours) with the normal and the classic TLS handshake, using the same Trivy the scans use; nothing is downloaded. A table shows what works and why the rest fails, KubeEZ recommends the settings, and **Apply these Trivy settings** applies them.

**Routine:** weekly, open Fix first, update the top images, download the PDF as evidence.

### Certificates and metrics

- **External Secrets** (Pro, on the Security page) — sync status of each ExternalSecret, Sync now.
- **Certificates** — cert-manager certificates (expired, failing, expiring within 14 days first), issuers, stuck ACME challenges; **Renew now**; alerts at 14 / 7 / 3 / 1 days.
- **Delivery** — DORA: deployment frequency, change failure rate, recovery time, lead time for changes.

---

## 13. Team, roles and approvals

| Role | Can do |
|---|---|
| Admin | Everything in the workspace |
| Operator | Deploy, scale, upgrade, manage add-ons and apps, act on incidents |
| Viewer | Read-only; never passwords or tokens |

Pro adds **custom roles**, a different role **per cluster or cluster label**, **namespace-only** access, **two-person approvals** for dangerous actions, **temporary access** with a countdown, and an **access review** CSV. People can sign in with a username or email, Google / GitHub, or your company **SSO** (OpenID Connect).

---

## 14. Compliance

A live scan of each cluster mapped to **CERT-In 2022**, the **DPDP Act 2023 & Rules 2025**, **ISO/IEC 27001:2022** and **CIS** (kube-bench): 29 controls with evidence and fixes, scores and history, a sealed PDF report, monthly reports, and a pre-filled CERT-In incident report. A tamper-evident audit trail keeps every change and sign-in for 400 days.

---

## 15. Features and plans

**Plan & usage** (sidebar → Help) shows your plan, the Pro trial's days left, how much of each limit you use, and every feature with ✓ (you can use it) or 🔒 Pro. The top bar shows "Pro trial · N days left" or "Free · Upgrade".

| | Free | Pro / Enterprise |
|---|---|---|
| Clusters · nodes · team members | 1 · 5 · 1 | Pro 10 · 50 · 5; Enterprise as agreed |
| Deploy, upgrade, scale, connect existing clusters, auto-healing, Ask AI | ✓ | ✓ |
| Apps (Helm) with drift check; GitOps view, sync and new apps | ✓ | ✓ |
| Security scans (dashboard, fixes, CSV download), certificates, DORA, app metrics, costs, hibernate | ✓ | ✓ |
| Security report (PDF) | — | ✓ |
| Registry pull secrets, debug containers | ✓ | ✓ |
| Add-ons | Dashboard, Metrics Server, Explorer, Ingress, cert-manager, Trivy, Argo CD, Flux | All 29, plus advanced settings |
| Alerts | 1 channel (Telegram, email or webhook), critical only | Every channel, rules; CVE, certificate and GitOps alerts |
| Deploy guards (CVE gate, signatures, deploy risk, auto-rollback) | — (the preview says what the CVE gate would stop) | ✓ |
| Pipelines (deploy tokens, previews, promote by PR, promotion, deploy from chat) | — | ✓ |
| Rollouts, KEDA, scheduled hibernate, External Secrets | — | ✓ |
| Custom roles, two-person approval, compliance reports, backups | — | ✓ |

- **Pro trial:** every new hosted workspace gets 14 days of Pro — every feature and Pro limits, no card. Afterwards it is Free; nothing is deleted, but you cannot add beyond the Free limits and Pro sections show an upgrade card.
- **When the trial ends** you cannot miss it: in its last 3 days a banner says when it ends and what gets locked (once a day); on the day after, a banner says it ended, what is locked now and whether the workspace is over a Free limit (those clusters keep running; nothing more can be added) — with **Upgrade to Pro**. The top bar then shows **Trial ended · Upgrade**.
- **On Free**, a Pro section shows a **Pro** card with what it does and **Upgrade to Pro**, instead of its content; a Pro button (Assess risk, a deploy token…) explains the upgrade when clicked. The server checks every one of them too.
- **Pro and Enterprise include every feature** — Enterprise differs only in quantities and support.

Which features exist is decided for the whole server (by whoever runs it); your plan decides which you may use.

---

## 16. When something goes wrong

| You see | What to do |
|---|---|
| SSH connection refused | Install and start `openssh-server` on that server. |
| Gateway Agent offline | Check the machine is up; run the install command again. |
| Agent log: "unable to get local issuer certificate" | The network inspects HTTPS: run the install command again (the agent then trusts the computer's certificates), or ask IT to exempt KubeEZ. |
| "The server's identity changed" (SSH host key) | Reinstalled server: an admin clicks **Trust the new key**. Otherwise do not — check the network. |
| "… you chose to set that up yourself" (sudo) | Run the command from the message on that server, or tick **Let KubeEZ set up sudo**. |
| Install stopped midway | **Resume installation**. |
| Add-on failing | Add-ons → Manage & logs → Logs, fix, then **Repair**. |
| "… did not become ready — the pod says: …" | The end is the add-on's own error; fix it in the add-on's Settings and install again (the previous version was put back). |
| Metrics Server "kubelet certificates" | Turn off **Verify kubelet certificates** in its settings and install again. |
| GitOps app stays Progressing | Read the reason; usually a LoadBalancer Service waiting for an IP — install MetalLB or use `kubectl port-forward`. |
| GitOps app Failed: "app path does not exist" | Wrong folder: remove the app, create it again with **Find folders to deploy**. |
| "This node cannot reach …" / "Offsite upload failed" | The control-plane cannot reach the offsite storage; fix the address / firewall, **Test** again. Snapshots are still kept locally. |
| Security: "Scanner is not working" | **Open Add-ons → Trivy Operator → Repair**; for stuck scan pods free CPU / memory or set scans at the same time to 1. |
| Security shows 0 vulnerabilities | Only means safe when the box says *Scanner is working* and an image scan happened. |
| Upgrade blockers | Open the report, fix the listed resources, retry. |
| 423 change freeze | Wait, or an admin overrides with a reason. |
| 428 needs approval | A second person approves on **Approvals**. |
| Deploy blocked by CVE / signature policy | Fix or sign the image, add the signing key, or an admin overrides. |
| "turned off" / "part of the Pro plan" | Turned off on the server (ask whoever runs it), or upgrade the plan. |

More: [TROUBLESHOOTING.md](TROUBLESHOOTING.md) and **Help → Docs → Troubleshooting**.
