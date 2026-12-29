# KubeEZ demo videos — scripts

Two videos, recorded from the same session:

1. **The 2-minute demo**: for the landing page, Product Hunt, the Show HN post and social media. It shows one story: empty servers → a running cluster → an app → an alert.
2. **The full feature tour, about 15 minutes in chapters**: for YouTube. It covers every feature, one chapter each. Each chapter is also a short clip (30–90 s) for LinkedIn, X and Reels.

Each scene has what to **show** on screen and what to **say** (the narration). Speak slowly. The narration is in simple English; record a Hindi/Hinglish version too if your audience is Indian.

---

## Before you record

- **Servers:** 3 fresh VPS (1 control plane, 2 workers), Ubuntu 22.04 or 24.04, 2 vCPU / 4 GB each. Have their IPs and SSH key ready.
- **A second, existing cluster** (k3s on one VPS is enough) for the "Connect" chapter.
- **A fresh KubeEZ workspace** with the Pro trial on, so every feature is visible.
- **Alerts:** a Telegram bot or a Slack channel already set up, so the alert arrives on camera.
- **Screen:** 1920×1080, browser zoom 110–125 %, dark theme, hide bookmarks, turn off notifications.
- **Long waits** (a cluster install takes 5–10 minutes): record them fully, then cut. Keep 3–4 seconds of the live log, then show a "⏩ 6 minutes later" card.
- **Never show real secrets**: blur SSH keys, tokens, emails and IPs in editing, or use throw-away servers you delete afterwards.
- **Tools:** OBS Studio (free) to record, plus a USB microphone. Edit in DaVinci Resolve, or Clipchamp on Windows (both free). Add captions: many people watch without sound.

---

## Video 1 — the 2-minute demo

| Time | Show | Say |
|---|---|---|
| 0:00–0:08 | Landing page hero: "Kubernetes on your servers, calm as a cloud." | "Running Kubernetes on your own servers usually needs a DevOps team. KubeEZ does that work for you." |
| 0:08–0:20 | Click **Deploy New Cluster**. Add 3 nodes (IP, user, SSH key). Pick a version and add-ons. | "Add your servers, choose the Kubernetes version, pick add-ons like ingress and monitoring, and press Deploy." |
| 0:20–0:35 | The live install log, each step turning green. Cut to "⏩ 7 minutes later", then the cluster page, healthy. | "Every step is shown live. A few minutes later you have a production-ready cluster, on servers you own." |
| 0:35–0:50 | **Apps → Helm**: install WordPress (or nginx). It shows Running. | "Install apps with Helm in a couple of clicks. Upgrades and rollbacks are one click too." |
| 0:50–1:05 | **Pulse** overview: health, nodes, incidents. | "Pulse shows every cluster at a glance: what is healthy, what needs you, and why." |
| 1:05–1:20 | Stop a pod or fill a node. Phone screen: a Telegram alert arrives. KubeEZ shows the incident with an AI explanation. | "When something breaks, you hear about it on Telegram, Slack, Teams or email, with the reason and the fix." |
| 1:20–1:35 | **Backups**: a cluster snapshot, then the offsite backup settings. | "Snapshots and encrypted off-site backups mean a bad day stays a small one." |
| 1:35–1:45 | **Connect**: an EKS/GKE/k3s cluster appears in the same console. | "Already run clusters on EKS, AKS, GKE or k3s? Connect them too: one console for everything." |
| 1:45–2:00 | Pricing page, then sign-up. Text on screen: **k8scluster.space** · "Free for 1 cluster · Pro free for 14 days". | "Start free with one cluster. No card needed. KubeEZ — Kubernetes on your servers, calm as a cloud." |

---

## Video 2 — the full feature tour (chapters)

Put each chapter title on screen and add YouTube chapter timestamps to the description.

### 1. What KubeEZ is (0:00)
**Show:** the landing page, then the console home.
**Say:** "KubeEZ installs production Kubernetes on servers you own, or connects the clusters you already run. Then it upgrades, backs up, heals and audits them for you, from one console. Your apps and data stay on your servers."

### 2. Sign up and find your way (0:40)
**Show:** sign up → email code → the welcome screen → the sidebar → the search / command palette.
**Say:** "Sign up with email, Google or GitHub. New workspaces get Pro free for 14 days. Everything is in the sidebar, or press the search to jump anywhere."

### 3. Server requirements and the Gateway Agent (1:20)
**Show:** the Docs → Server Requirements page, then **Gateway Agents** → start an agent with the one-line command on a private server → it shows Online.
**Say:** "KubeEZ needs SSH access to Linux servers: Ubuntu, Debian, Rocky or RHEL. Servers in a private network? Run the Gateway Agent there. It connects out to KubeEZ over TLS, so you open no inbound port."

### 4. Deploy a cluster (2:10)
**Show:** **Deploy New Cluster** → nodes → version → CNI → add-ons → Deploy → the live log → done.
**Say:** "Add the control-plane and worker nodes, pick the Kubernetes version and network plugin, and choose add-ons. KubeEZ checks each server first, then installs step by step. If something fails, you see exactly where and why, and you can **resume** the install instead of starting again."

### 5. Connect an existing cluster (3:20)
**Show:** **Connect** → choose Agent / kubeconfig / SSH → EKS or k3s → the cluster appears, provider detected.
**Say:** "Already have clusters? Connect EKS, AKS, GKE, k3s or OpenShift. KubeEZ detects the provider, starts read-only, and turns on health, incidents, AI and compliance. With your cloud account it can even manage node pools and upgrades."

### 6. The cluster page, kubectl and terminal (4:10)
**Show:** the cluster page (nodes, workloads, events) → download the kubeconfig → open the web terminal (request access → approved → shell).
**Say:** "Each cluster has its own page: nodes, workloads and events. Download a kubeconfig for kubectl, or open a terminal in the browser. Terminal access is just in time: a reason, a time limit, optional approval, and every session is recorded."

### 7. Day-2: add nodes, upgrade, remove (5:00)
**Show:** **Add Worker Nodes** → **Upgrade Kubernetes** (choose the next version → the node-by-node log).
**Say:** "Grow the cluster by adding workers. Upgrade Kubernetes node by node with checks before and after each step, so your apps keep running."

### 8. Add-ons (5:50)
**Show:** the **Add-on Catalogue** → install monitoring or ingress → **Settings & Updates** → **Health, Logs & Uninstall** → **KubeEZ Explorer** → **S3 Object Storage**.
**Say:** "The catalogue has ready, tested add-ons: ingress, certificates, monitoring, storage, S3 object storage and more. Change their settings, update them, read their logs, or uninstall cleanly. Explorer lets you browse what is in the cluster."

### 9. Apps with Helm (6:50)
**Show:** **Helm Apps** → install a chart → upgrade it → roll back → the drift check.
**Say:** "Install any Helm chart. Upgrade or roll back with one click, and KubeEZ tells you when what is running has drifted from what you installed."

### 10. Environments, GitOps and delivery (7:40)
**Show:** **Environments & Delivery** → **GitOps** (Argo CD / Flux apps, sync) → **CI Webhook & Previews** (a CI token, a preview environment) → **Deploy from Chat**.
**Say:** "Set up environments such as dev, staging and production. View and sync Argo CD or Flux apps. Give your CI a deploy token, get a preview environment for each pull request, and promote by pull request. You can even deploy from Slack or Telegram: type the release, confirm with a code, and the result comes back in the chat."

### 11. Deploy guards (8:50)
**Show:** **Deploy Guards** → CVE gate, image signatures, deploy risk, auto-rollback.
**Say:** "Deploy guards stop risky releases: images with critical CVEs, unsigned images, or risky changes. If a rollout goes wrong, KubeEZ rolls it back."

### 12. Day-2 operations (9:30)
**Show:** **Day-2 Operations**: canary / blue-green, autoscaling, sleep schedules, External Secrets.
**Say:** "Roll out with canary or blue-green, autoscale, put dev environments to sleep at night to save money, and sync secrets from your secret manager."

### 13. Security scans, certificates and metrics (10:10)
**Show:** **Security Scans** (findings with fixes) → **Certificates & Metrics** (expiry dates, DORA metrics, costs).
**Say:** "Scan images and configuration, with a fix for each finding. Watch certificate expiry dates, delivery metrics and cost per app."

### 14. Backups and disaster recovery (11:00)
**Show:** **Cluster Snapshots** → **Volume Backups** → **Offsite Backups** (the recovery key) → **Disaster Recovery** (restore) → **KubeEZ Config Backups**.
**Say:** "Take etcd snapshots, back up volumes, and send encrypted backups off-site to your own storage. Only you hold the recovery key. When disaster strikes, restore the cluster step by step."

### 15. Auto-healing and incidents (12:00)
**Show:** break something (crash a pod) → an incident opens → KubeEZ heals it or suggests the fix → the timeline.
**Say:** "KubeEZ watches for common failures and heals what it safely can. Everything else becomes an incident with a timeline and the likely cause."

### 16. KubeEZ AI (12:40)
**Show:** **Ask AI** a question about the cluster → **AI Advisor** (security and cost findings) → AI settings (your own engine, masking).
**Say:** "Ask questions about your cluster in plain language. The Advisor finds security risks and wasted money. You bring your own AI engine, and KubeEZ removes secrets before anything is sent."

### 17. Alerts (13:20)
**Show:** **Alerts** → add Telegram / Slack / Teams / WhatsApp / email → rules → a test alert arrives.
**Say:** "Get alerts where your team already is. Set rules for what matters, and stay quiet for what doesn't."

### 18. Compliance and audit (13:50)
**Show:** **Compliance & Audit**: the CERT-In / DPDP / ISO 27001 / CIS report → the sealed report → the audit trail.
**Say:** "A live scan maps every cluster to CERT-In, the DPDP Act, ISO 27001 and the CIS Benchmark, with a fix for each finding and a sealed report for your auditor. Every action is in a tamper-evident audit trail."

### 19. Team and roles (14:30)
**Show:** **Team & Roles**: invite a member, choose a role, custom roles, two-person approvals.
**Say:** "Invite your team as admins, operators or viewers, or make custom roles. Risky changes can need a second person's approval."

### 20. Security and privacy (15:00)
**Show:** the **/security** page.
**Say:** "Your apps stay on your servers. Credentials are encrypted, private servers need no open port, and every action is recorded. The details are on our security page."

### 21. Plans and wrap-up (15:30)
**Show:** the Plans page: Free / Pro / Enterprise, ₹ INR / $ USD, monthly / 6 months / yearly.
**Say:** "Free runs one cluster for real. Pro adds the features a team needs in production, with ten clusters and five members. It's $49 a month, or less in India. Start free at k8scluster.space."

---

## YouTube description (copy and paste)

```
KubeEZ installs production Kubernetes on servers you own — or connects the clusters you already run — then upgrades, backs up, heals and audits them for you.

Start free (1 cluster, no card): https://k8scluster.space
Security: https://k8scluster.space/security

Chapters
0:00 What KubeEZ is
0:40 Sign up and find your way
1:20 Server requirements and the Gateway Agent
2:10 Deploy a cluster
3:20 Connect an existing cluster (EKS, AKS, GKE, k3s)
4:10 Cluster page, kubectl and terminal
5:00 Add nodes and upgrade Kubernetes
5:50 Add-ons
6:50 Apps with Helm
7:40 Environments, GitOps and delivery
8:50 Deploy guards
9:30 Day-2 operations
10:10 Security scans, certificates and metrics
11:00 Backups and disaster recovery
12:00 Auto-healing and incidents
12:40 KubeEZ AI
13:20 Alerts
13:50 Compliance and audit
14:30 Team and roles
15:00 Security and privacy
15:30 Plans
```

Change the timestamps to match the final cut.
