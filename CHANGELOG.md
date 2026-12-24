# Changelog

All notable changes to KubeEZ will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Changed — project checks
- **ESLint** for the backend and the frontend (`npm run lint`, also in CI). Errors are real bugs and fail the check; leftovers (unused names, missing effect dependencies) are warnings.
- **Dependency advisories fixed** — `npm audit` now reports nothing for the backend or the frontend, dev tools included: Vite 7.3.8 (the 7.3.7 dev server, when reachable on the network, allowed remote code execution — `npm run dev` only, not the built console), jsdom 31 for the frontend tests (parse5 denial of service), `semver` and `postcss-selector-parser` (moderate).
- **Gateway Agent, cron fallback:** a removed agent leaves a `revoked` mark beside its config, so the 5-minute cron check no longer starts it again; installing again clears the mark.
- `QUICKSTART_VPS.sh` points to this repository and to `deploy.sh` (it named a placeholder repository and started the development stack).
- `IMPROVEMENTS.md`: known gaps brought up to date (the agent runs on Node 24, the console has a Content-Security-Policy, the frontend has tests and a linter).


### Fixed — Gateway Agent connects from more networks
- **Company proxy:** the agent now goes out through an HTTP proxy (a CONNECT tunnel, TLS still checked end to end). The installer saves the proxy in the agent's config, so the service still uses it after a reboot. Linux / macOS read `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` (or `--proxy`); Windows takes `-Proxy`, the environment, or the Windows system proxy. A login in the proxy address works; a wrong login is reported as HTTP 407. The proxy password is never logged.
- **Old Linux:** on systems too old for Node.js 24 (glibc below 2.28, e.g. CentOS 7, Amazon Linux 2), the installer stops with a clear message instead of reporting success.
- **Cannot reach KubeEZ:** the agent log now explains a DNS failure or timeout (check outbound 443, or set a proxy).
- **Agents page:** an agent still "Pending" after a minute shows what to check and where its log is.


### Fixed — Gateway Agent install on Windows, Linux and macOS
Tested end to end: generate the token, install, online, crash, Install / Reconnect, reboot, remove. Linux on Ubuntu 22.04 and 24.04, Debian 12, Rocky 9, Amazon Linux 2023 and Fedora (root and non-root). Windows 11 as a normal user. macOS only in a stand-in (bash 3.2, launchd simulated), not on a Mac.
- **Linux / macOS command**: the installer is downloaded first, then run. Before, a failed download (KubeEZ unreachable, DNS, a proxy) ran an empty script and said nothing; now it stops with curl's error. The downloaded file is private (`mktemp`) and the installer deletes it.
- **macOS**: launchd started a removed agent again every 15 seconds, without end. It now restarts the agent only after a crash.
- **Windows**:
  - The command stops on a failed download.
  - No progress bar, so the Node.js download is not slowed to a crawl.
  - TLS 1.2 on for older Windows Server.
  - The agent log shows dashes, not `ΓÇö`.
  - A task first set up from an Administrator PowerShell can't be changed by a normal user. The installer now says to run the command as Administrator to keep it.
- Messages name the **Gateway agents** page (it was called Tunnels).

### Removed — KubeEZ no longer ships an AI model of its own

KubeEZ AI stays: Ask AI, explanations, fixes, Create YAML, ChatOps and the rest work with the AI each workspace connects (OpenRouter sign-in, a cloud API key, or a model on your own machine or network). What is gone is the model KubeEZ itself provided:

- **The KubeEZ AI add-on** (Ollama inside a cluster). It is no longer in Add-ons, nor among the Free add-ons (29 add-ons now). The **KubeEZ AI add-on** engine is gone from Connect AI. Engines that used it are no longer used. On start, KubeEZ forgets the add-on on every cluster record (and its saved settings), and logs the clusters that had it. It does not uninstall anything: a cluster that has the add-on keeps running it until you remove it with `helm uninstall kubeez-ai -n kubeez-ai`, then `kubectl delete namespace kubeez-ai`.
- **The KubeEZ server model** (`KUBEEZ_AI_URL` / `KUBEEZ_AI_MODEL`). KubeEZ no longer downloads or uses a model next to the server. These variables no longer do anything.
  - The "Server model: questions per day" setting is gone.
  - When no engine is connected, Ask AI says so instead of falling back to a built-in model.
- **`ai-offline.sh`** — it was for the server model and the add-on. For a network without internet, copy the model files to your own runtime (for Ollama: `ollama pull` elsewhere, then copy `~/.ollama/models`) and connect it. If KubeEZ cannot reach it directly, use **How KubeEZ reaches it → one of your clusters**.

### Fixed — Flannel and Calico work with every Kubernetes version, on install and on upgrade
- **Calico follows the Kubernetes version.** Every cluster used to get Calico v3.28.0, which Calico tests only up to Kubernetes 1.30. Now each Kubernetes version gets the newest Calico tested with it (docs.tigera.io): 1.27–1.28 → 3.28.5, 1.29–1.30 → 3.29.7, 1.31 → 3.30.7, 1.32–1.33 → 3.31.7, 1.34 → 3.32.4, 1.35–1.37 → 3.33.1. A version newer than the table gets the newest Calico and the log says it is untested.
- **Flannel is pinned** to v0.28.11 (was "latest", a different file on every install).
- **Pinned and checked.** Every manifest is downloaded from a fixed tag and checked against its SHA-256 before it is applied; a changed file is refused (`CNI_CHECKSUM`), never applied. Applied server-side (Calico's CRDs are too large for client-side apply). Install now waits for the plugin to be ready and fails with a reason (`CNI_DOWNLOAD`, `CNI_NOT_READY`) instead of carrying on.
- **Upgrades bring the network plugin along.** After every node is upgraded, Calico moves to the release for the new Kubernetes version — one release at a time, each rolled out before the next, so a cluster still on 3.28.0 climbs safely — and Flannel to v0.28.11 (an old copy in kube-system is removed first). The Calico in place is tested with the next Kubernetes too, so the network keeps running in between. Clusters that did not record their plugin are detected. If this step fails, Kubernetes keeps its new version, the log says how to finish, and upgrading to the same version again runs just this step.
- **kubectl for connected clusters matches their version.** The image's kubectl serves clusters within one minor version of it (Kubernetes' skew policy); a cluster further away gets the kubectl of its own version (its newest known patch), downloaded once from dl.k8s.io, checked against the official SHA-256 and cached. Offline, or `KUBEEZ_KUBECTL_DOWNLOAD=off`: the image's kubectl, and the log says so.
- Tests: `cni-versions.test.js` runs the real script against a fake node — every Kubernetes 1.27–1.37 gets a Calico that Calico tests with it, each upgrade step keeps a tested Calico, the step-by-step chain, Flannel, auto-detection, a tampered manifest never applied; `kubectl-binaries.test.js`; the upgrade test now checks the network plugin step and that its failure keeps the new version. End-to-end: `CNI=calico` for `tests/e2e/e2e.sh`, and CI installs with Calico on 1.28, 1.32, 1.34, 1.37 and runs the multi-node upgrade with both plugins (Calico 1.34 → 1.37).

### Security — the backend container keeps only the root powers its sandbox needs
- The backend runs as root in its container on purpose: that is how each imported cluster's scripts run as their own unprivileged user, unable to read KubeEZ's data (a non-root server would run them as itself — with its secrets in reach). It had every default root power, though. `docker-compose.prod.yml` now drops them all and adds back the five the sandbox uses — `CHOWN` (give the run folder to the cluster's user), `SETUID` / `SETGID` (become it), `KILL` (stop a script that runs too long), `DAC_OVERRIDE` (clear its folder) — with `no-new-privileges`. Checked: the whole backend suite and a new sandbox test (`sandbox-root.test.js`: runs as its own user, cannot read root-only files, `sudo` stays a no-op, killed on timeout with what it started, its folder removed) pass under exactly these powers, also inside the built image; without `DAC_OVERRIDE` the sandbox fails.
- The images install exactly the locked dependencies (`npm ci`); the backend image drops its build tools after building the agent bundle (`npm prune --omit=dev`).

### Fixed — kubectl and helm in the backend image are current
- kubectl 1.34 talked to clusters up to 1.37 — outside Kubernetes' one-minor-version skew policy for 1.36 and 1.37. It is **kubectl 1.36.8** now (supported with 1.35, 1.36 and 1.37 — the versions KubeEZ supports), and **helm 3.22.2** (was 3.19.0). Clusters on 1.34 or older (end of life) are outside kubectl's range now; upgrade them.

### Security — frontend test tooling without known vulnerabilities
- Vitest 3 (added with the frontend tests) pulled in `tinypool` and `@vitest/mocker` versions with advisories (2 critical, 1 moderate — development and CI only, never in the console). Vitest 4.1: `npm audit` reports 0.

### Security — KUBEEZ_MODE has one spelling; a typo stops the start
- The code defaulted to `self-hosted`, the docs said `selfhosted`, and every protection compared the value as written: `KUBEEZ_MODE=SaaS` (or `sass`) quietly ran a hosted server as self-hosted — SSH to private addresses allowed, the one-time setup open. `utils/mode.js` is now read first: `saas` / `selfhosted` in any case, `self-hosted`, `self_hosted`, `hosted`, `on-prem`… become `saas` or `selfhosted`, written back to `KUBEEZ_MODE` so every check sees a known value; anything else stops the backend at start with a clear message. `/api/config` and the license service answer `selfhosted`.
- `.env.example` explains the setting (it was missing although the docs said to set it there).

### Security — the Content-Security-Policy allows WebSockets to KubeEZ only
- `connect-src 'self' ws: wss:` let a page open a WebSocket to any host (an injected script could send data out that way). It is now `'self'`, which covers KubeEZ's own `ws:` / `wss:` address (CSP 3 — every current browser) — in the console (`frontend/nginx.conf`) and in the Explorer.

### Added — frontend tests
- Vitest with jsdom and Testing Library (`cd frontend && npm test`, also in CI before the build): the account storage cleanup at sign-in, the last-cluster memory, what the wizard sends for a node (`utils/nodes.js`), the sudo notice (`components/SudoNotice.jsx`) and *Trust the new key* (what is sent, and what an admin-only refusal shows).

### Fixed — backend tests that sometimes failed together
- Test servers took a random port from a range; two test files running at once sometimes got the same one — the second server died with EADDRINUSE, and its tests could talk to the other file's server. The OS picks a free port now (retried if taken in between), and a test checks the answer came from its own server.

### Docs — brought up to date
- README (Safe SSH, the agent on every OS, KUBEEZ_MODE, frontend tests), SETUP, DEPLOY (security checklist: mode, host keys, scripts; reinstall Gateway Agents after an update that changes them), SUDO_SETUP (the wizard's question, password on stdin, removal on delete), TROUBLESHOOTING (host key changed, HTTPS inspection, Entra ID, installer errors, mode, `returnToken`), USER_GUIDE, API (install request as the console sends it, `sudoSetup`, node checks and host keys, `returnToken`), TESTING_GUIDE and CONTRIBUTING (frontend tests), and the console's built-in Docs (Gateway Agent, Deploy, Remove, Security, Troubleshooting).

### Security — the session token is no longer in sign-in answers (unless a script asks)
- Sign-in, setup, sign-up, email verification and password change answered with the session token in the JSON body as well as in the httpOnly cookie. The console never used it; any script on the page could read it (one XSS away from a 24-hour session). The body now carries it only when the request asks with `"returnToken": true` (exactly `true`) — for scripts that use `Authorization: Bearer`. The browser keeps using the cookie.
- **Scripts that sign in and read `token`**: add `"returnToken": true` to the request (API.md shows it). Deploy tokens (`kzt_…`) and MCP tokens are unchanged.

### Fixed — Gateway Agent behind a network that inspects HTTPS
- A company proxy or firewall that inspects HTTPS re-signs KubeEZ's certificate with its own CA. The computer trusts that CA, Node's built-in list does not: the agent never connected ("unable to get local issuer certificate", over and over). The installers now start Node with `--use-system-ca` — the agent trusts what the computer trusts. A Node already on the computer is used only when it knows that option (22.15 or newer); otherwise the installer uses its own portable Node 24, so this works on every Windows, Linux and macOS machine.
- The agent's log says what such an error means (the network inspects HTTPS; install the agent again, or ask IT to exempt the KubeEZ address).
- "…" in the agent's log read as "ΓÇª" in Windows PowerShell; it is "..." now.

### Fixed — Gateway Agent installers: a service that never starts the agent falls back instead of failing
- **Windows**: run as Administrator, the installer made a task "at boot" that logs on without a password (S4U). Windows never runs such a task for a Microsoft Entra ID (Azure AD) account — the install ended with "the agent did not start" and an empty log. It now falls back to a task at login, then a login entry, and says why. A login entry left by an earlier install is removed when the task runs (it started a second copy).
- **Linux / macOS**: a service that was set up but did not start the agent (launchd from an SSH session without a desktop login, a systemd unit that does not come up) ended the install with an error; it is taken away again and the agent runs in the background with a cron watchdog.
- **All**: an agent that exits at once counted as started (it was "seen" for a moment); it must now still run 3 seconds later. When it does not start, the right log is shown (its own log, or the systemd journal for a system or user service) — or, when it never ran, the command to run it by hand and see why.

### Security — SSH host keys are checked; the sudo password never goes into a command line
- **Host keys** (services/knownHosts.js): KubeEZ never checked which machine answered on a node's address — anyone in between could pose as the node and collect its SSH password. The first connection now records the node's host key (per workspace, address and port); a later connection that shows another key is refused **before any login is sent** (HOST_KEY_CHANGED, with both fingerprints). Direct SSH, node checks, node shells and Gateway Agents (new agent capability `hostkey`: KubeEZ sends the trusted key, the agent refuses another and reports the key it saw) all check it.
- A reinstalled node: **Trust the new key** in the node check (admins; `POST /api/nodes/host-keys/forget`, in the audit trail). Deleting a cluster forgets its nodes' keys (not those another cluster of the workspace still uses). Agents installed before this update connect as before until they are reinstalled (one command, same token).
- **Sudo**: for a non-root login KubeEZ writes `/etc/sudoers.d/kubeez-<user>`. The password used to be in the command line (`echo '<password>' | sudo -S …`), readable by other users of the node in `ps`; it now goes to sudo on its **input** (agent capability `stdin`; an older agent is told to update instead of being handed the password). A node with `requiretty` gets a terminal.
- The wizard **says it** when a node uses a non-root login — what is changed, the file, and that it is removed with the cluster — and it can be turned off ("I set it up myself": KubeEZ writes nothing and shows the one command). **Deleting a cluster removes the rule** from its nodes (in the background; a node that cannot be reached is logged).
- `options: { pty }` was never passed by node-ssh (its option is `execOptions`): no command had a terminal — unchanged for other commands; the sudo setup asks for one only when the node requires it.
- A failed sudo setup left its SSH connection open; it is closed now.

### Fixed — auto-healing stopped watching every cluster when the clusters file could not be read
- `getClusters()` answers [] on a read error; the minute resync took that as "every cluster was deleted" and stopped all watchers until the next minute. It now reads strictly and skips that resync (`getClusters({ strict: true })`; a missing file is still "no clusters").

### Fixed — a deleted cluster left its incidents, environments, freezes and reports behind
- prod: with no cluster left, Incidents still listed 133 incidents of the deleted k8s-prod — 13 of them still open — and counted them in the stats. A delete removed the cluster record and stopped its watchers, but nothing KubeEZ kept about it; `deliveryStore.dropCluster` and `complianceStore.dropCluster` existed and were never called.
- **On delete** (services/clusterCleanup.js `forgetCluster`): its incidents (open ones too), Delivery environments with their chat-deploy rules, preview environments, hibernate schedules, its place in change freezes, compliance reports, security trend and Trivy settings, CVE alert state, volume backup settings, maintenance window, deploy lead times, offsite sync result, RBAC sync status, "seen" badges and add-on settings.
- **At start** (`sweepDeletedClusters`): the same for clusters deleted before this version — once the update is deployed, the old k8s-prod incidents are gone. Skipped when clusters.json cannot be read (never taken as "every cluster was deleted"); add-on settings are not swept (a running install writes them before its cluster is saved).
- A change freeze whose only clusters are deleted is removed — emptied, it would have frozen every cluster of the workspace.
- Kept on purpose: the audit trail, the alert history, terminal recordings and access grants / approvals (they expire), etcd snapshots and offsite copies (disaster recovery).

### Added — motion across the console
- **Pages** rise out of a blur when you move to another section, their first blocks one after another; **cluster tabs** slide in. **Dialogs** (Ctrl + K too) spring up over a fading backdrop, side drawers slide in.
- **Bay slots** (every cluster tab and the node bay) drop into place one after another, lift under the pointer and the picked one glows; **numbers count up** and **capacity bars fill** from empty.
- Sidebar marker for the open page, cards that lift and glow, primary buttons that glow and spring when pressed, **toasts** that spring in and slide away, a shimmer for loading placeholders.
- Entrances are CSS keyframes with fill "backwards": nothing stays transformed afterwards (dialogs inside a page keep their place). All of it stops under the system's *reduce motion* setting. Main bundle +0.4 kB.

### Fixed — toasts
- The time-left bar always ran 5 s whatever the toast's duration, and sat outside the toast (its box was not positioned); a toast that stays open has no bar.

### Fixed — license key on self-hosted servers, a fixed secret without APP_SECRET, vulnerable dependencies
- Settings showed **Activate License Key** only for `KUBEEZ_MODE=self-hosted`; the documented value is `selfhosted`, so the only place to enter a license key was hidden. It now shows on every server that is not SaaS.
- Without `APP_SECRET`, compliance report seals and the Trivy CVE database relay keys were signed with the fixed value "kubeez" — anyone could forge a "sealed" report. They now use a key derived from `master.key` (utils/cryptoUtils.js `serverSecret`); with `APP_SECRET` set nothing changes. Servers that ran without APP_SECRET: older reports show as changed, and the Trivy settings need applying again.
- Bay slots: ids of items whose names differ only in punctuation ("my.app" / "my_app") were the same, so a slot could jump to the wrong row.
- Dependencies: `ws` 8.23.1 (memory exhaustion DoS, GHSA-37g9-w4hg-h9qr), `react-router-dom` 7.18.7 and `cross-spawn` (npm audit: 0 vulnerabilities in backend and frontend).

### Changed — every cluster tab in the bay look
- Shared parts (components/ui/Bay.jsx): **BayHeader** (hex icon, status lights with a word), **BayStats** (numbers as capacity bars), **SlotBoard** (dashed slots with state and chips, All / Needs a look / tab filters / Find) and **scrollToItem** (jump to the item's row and light it up).
- **Apps**: releases deployed / failed / in progress / changed by hand / add-ons; a slot per release (revision, drift, add-on, environment). **GitOps**: apps in sync, out of sync, failed, progressing; a slot per app (sync, health, drift; Argo CD / Flux filters). **Security**: a slot per image, worst first (critical / high, fixable, workloads) — opens the Images list for that image. **Certificates**: valid / expired / expiring / issuing / stuck; a slot per certificate with the days left. **Delivery**: a slot per workload rolled out (rollouts, failed, last). **Add-ons**: healthy / failing / updates / not installed; a slot per add-on (pods ready, update) — opens its pods.
- The detailed lists stay below each bay with every action they had. Backups, Explorer and the Apps panels (rollouts, metrics, costs, operations) and the Security panels use the bay surface. Dark and Zen; phones get two slots across.

### Fixed — a critical CVE counted as high
- prod: CVE-2026-111497 (brotli-libs) is CRITICAL in four images but HIGH elsewhere; the CVE list kept the severity of the first report it met, so the weather, the sidebar badge, Today's focus and the CVE list said 1 critical CVE while the node bay showed it on four images. A CVE now counts at its worst severity (and highest score) across reports.

### Fixed — node bay on prod
- Static pods (etcd, kube-apiserver, kube-controller-manager, kube-scheduler) are owned by their Node: four slots were named "master.mine.com". The slot now shows the pod's own name without the node suffix (etcd, kube-apiserver …).
- The CVE chip counted an image's critical findings once per package (ingress-nginx: "4 CVE" for what the weather called 1 critical vulnerability). It now counts distinct critical CVE ids per image.

### Added — the node bay (Overview)
- The node map is now a **node bay** per node (NodeBay.jsx): node chips (worst first, "Waiting for a node" for unscheduled pods), the node's **capacity** — CPU, memory, pods in use against allocatable, with a tick for what the pods requested — and a dashed **slot per pod** (app name, state, CVE chip, restarts; wider for pods requesting ≥12 % of the node). A **Pods panel** lists the node's pods by **risk score** (state, restarts, critical CVEs of its images, missing requests) with the detail of the one picked and what to do. Filters: Needs a look, namespace, Find a pod.
- The pulse read adds each pod's CPU / memory requests, images and owner name, and each node's pod limit and requested totals; critical CVEs per image come from the last security read (no extra cluster call).
- Colours: dark charcoal bay with a dashed floor, white bay on Zen; the picked slot follows the accent colour; status colours keep their meaning. Checked at 375, 1024 and 1440 px, dark and Zen, with no sideways scrolling.

### Fixed — Change timeline full of "badges seen"; Today's focus listed images without a critical CVE
- prod: 148 of 150 timeline rows were "Ran badges seen" — opening a tab was recorded in the audit trail as a change. The audit trail no longer records it (nor the Explorer's update check), and the timeline drops such older rows (it now reads up to 1000 audit rows before filtering).
- prod: "1 critical vulnerability" listed three images — images with only fixable high CVEs were included. Only images with a critical CVE are listed now.

### Added — a new Overview: Cluster Pulse, Today's focus, Change timeline; a smarter Ctrl + K
- **Cluster Pulse** (every plan, feature `clusterPulse`): one short cluster read (`GET /api/clusters/:id/pulse`, cached 10 s; services/clusterPulse.js) — nodes (ready, control-plane, CPU / memory from kubectl top), every pod by node (running / starting / crashing with the reason / done, restarts), pods waiting for a node, the latest Warning events. The page shows the cluster **weather** (Clear / Cloudy / Rain / Storm and why), the pod counts, a **heartbeat line** of average CPU and memory (samples kept 2 hours in memory), and a **node map** — a card per node with its pods as coloured squares; click one for the reason, a hint and Logs & events.
- **Today's focus** (every plan, `GET …/focus`): the most urgent things across tabs, most urgent first, each with **Fix it** — nodes down, crashing pods, pods waiting for a node, busy nodes, open incidents, distinct critical CVEs (and how many are fixable), certificates expiring / failing, serious Explorer findings, a waiting (or out-of-support) Kubernetes upgrade. Built from what KubeEZ already read — no extra cluster load.
- **Change timeline** (Pro, feature `changeTimeline`, `GET …/timeline?hours=24|72|168`): audit-trail changes with who made them (only for roles with audit:view), incidents and their end, Warning events, daily changes of critical vulnerabilities — grouped by day, filter by kind. Free shows a Pro card.
- **Ctrl + K**: every tab of every cluster ("prod sec" → k8s-prod › Security; all typed words must match), **Recent** (last 5 opened, per browser), Today's focus and the theme switch as actions.
- Namespace-limited members see only their namespaces in all of it. A "How to use" box on each.
- **Appearance menu** (palette button in the top bar): Zen / Midnight and an **accent colour** — Default, Ocean, Teal, Fuchsia, Sunset (theme-accent.css recolours the accent scale of both themes, Zen flipped with light fills; buttons, focus rings and checkboxes follow). Saved per browser, applied before the first paint.
- **Phones**: a bottom bar — Clusters, the last cluster, Search, Incidents (count), Menu; toasts, the install indicator and the upgrade notice sit above it and fit the screen width. Checked at 375 px and 1440 px with no sideways scrolling of the page.

### Fixed — Overview health card said "No warnings" with 73 warnings
- Radar 1.16 names check severities critical / high / medium / low (was danger / warning): the top checks list came back empty and the card said "No warnings — nicely done." next to 73 warnings. Both namings are read now; with findings but no list the card points to All checks.

### Fixed — Apps drift for charts that put an object in another namespace
- prod: Apps → Drift showed an error for metrics-server ("the namespace from the provided object \"kube-system\" does not match the namespace \"metrics-server\"") — its chart puts a RoleBinding in kube-system and the drift check ran kubectl diff -n <release namespace> on the whole manifest. Objects that name their own namespace are now diffed without -n, the rest with it.

### Fixed — downloads had only critical / high; a PDF of every list
- prod: the page showed 2034 vulnerabilities (8 critical, 63 high, 1769 medium, 194 low) but the vulnerabilities CSV had 66 rows: the cluster read lists only critical / high one by one (to keep the page fast). Every download now does a **full read** (FULL_SECURITY_SCRIPT: every severity, misconfiguration checks of every severity, no 20-checks limit, never cached) — Excel, CSV and PDF carry all of it; the page and its numbers are unchanged.
- **PDF of every list** (Pro): Vulnerabilities, Images, Misconfigurations, RBAC, Secrets as a landscape table, worst first, severity in colour, header repeated on every page (`GET …/security/export.pdf?kind=`), and **Compliance as PDF** (`…/security/compliance?format=pdf`). Download menu: CSV and PDF next to each list.

### Fixed — a workload never scanned; downloads with old data
- prod: kubeez-explorer (radar) was never scanned: its scan job failed at once with "open trivy.yaml: permission denied" — with "images on the nodes" the scan runs as root inside the workload's image with every capability dropped, and radar's working directory is not root's. The scan now keeps **DAC_READ_SEARCH** (read any file; still read-only, no DAC_OVERRIDE). Apply the Trivy settings again to get it.
- **Scan errors in the last 3 hours** in Scan progress, from the operator's log — the operator deletes a failed scan job at once, so "Failed" showed 0 while scans failed. Known errors come with their fix.
- **Downloads** (Excel, CSV, PDF) always read the cluster fresh (no 2-minute cache, no other server process's cache), are never cached by the browser (no-store), and the file name has the time (…-2026-12-04-1230.xlsx).

### Added — downloads with structure; retry a skipped workload; node CIS checks on closed networks
- **Excel workbook** (`GET …/security/report.xlsx`, free; dependency-free writer `utils/xlsx.js`): Summary, Fix first, Vulnerabilities, Images, Misconfigurations, RBAC, Secrets — worst first, severity colours, frozen header with filters, column widths.
- **CSV**: readable headers (Namespace, Severity, CVE, Fixed in …), worst first.
- **PDF**: numbered sections with a contents list (page numbers) on the cover, a severity bar, the change in 7 days, a header on every page, table headers repeated across pages, zebra rows.
- **Scan this namespace** next to each workload under "Not scanned yet" (prod: kubeez-explorer never got a vulnerability report and no scan job — the operator does not retry).
- **Node CIS checks** setting (Trivy Operator): Automatic = off when the images are scanned on the nodes. prod: every node reconcile failed with "no compliance commands found" because the checks bundle could not be downloaded from mirror.gcr.io (TLS broken off).

### Added — security: live scan progress, trend, compliance, vulnerable image policy, weekly report
- **Scan progress** (live): every Trivy scan job — scanning / queued / failed, workload, node, run time, the reason it waits or failed — workloads without a report, and the results of the last 3 hours; X of Y workloads scanned. Every 5 s while scans run. `GET /api/clusters/:id/security/progress` (cached 4 s).
- **Trend**: one point a day per cluster (hourly watch + every whole-cluster read, 400 days) — chart with hover and table, change in 7 / 30 days. `GET …/security/trend?days=`.
- **Kubernetes compliance** (Pro, `securityCompliance`): the Trivy Operator's ClusterComplianceReports (NSA, PSS baseline / restricted, CIS) with controls and CSV. `GET …/security/compliance`.
- **Vulnerable image policy** (Pro, `cvePolicy`, Kyverno): a ValidatingPolicy `kubeez-block-vulnerable-images`, Audit or Enforce, critical or critical+high, fixable only, allow-list; refreshed hourly when the list changes. Only newly introduced images: controller-made pods are not checked, updates keeping an image pass. `PUT …/security/policy`.
- **Weekly security report** (Pro, `securityWeekly`): weekday / hour in server time, to the alert channels (new event `security_report`), "Send one now". `PUT …/security/weekly`, `POST …/security/weekly/send`.
- The How it works box covers all of it, and every panel (Scan now, Scan progress, Trend, Compliance, Image policy, Weekly report) has its own numbered **How to use** steps (closable, remembered).

### Added — Scan now, and How it works on the Security page
- **Scan now** (operators and admins; Free and Pro): whole cluster or one namespace — the reports there are deleted, leftover scan jobs cleared and the Trivy Operator restarted, so it scans again (it never retries a failed scan by itself). The page reads again every 30 s for 15 min; the last scan (when, who, what) is shown; a second one within 2 min answers 429; namespace-limited members scan only their namespaces; audit-logged as security.rescan. `POST /api/clusters/:id/security/rescan { namespace? }`.
- **How it works** box: install → automatic scans → reading the views → fixing → sharing → company networks, in the page itself.

### Added — scan the images already on the nodes
- prod, with the database finally loaded (fetched by the node): every scan still failed — Trivy downloads each image from its registry to scan it ("unable to find the specified image … remote"), over the same TLS 1.3 the firewall breaks. Trivy Operator setting **Scan the images: already on the nodes — no registry access** (Trivy's filesystem scan: each scan runs on the workload's node, as root, reading the image there). The network test recommends it whenever the registries are not reachable the plain way.

### Added — the CVE database fetched by the node itself
- prod again: KubeEZ's copy was broken off too from pods and nodes (OpenSSL: "tlsv1 alert internal error … SSL alert number 80") — the firewall breaks every TLS 1.3 connection; only the node's own curl (TLS 1.2) gets through. Delivered by KubeEZ → **Fetched by: the node**: a cron job on the first control-plane fetches KubeEZ's copy now and every 6 hours with the node's curl into /var/lib/kubeez/trivy-db, and the database server runs on that node (nodeName) and loads it from disk. The network test tries the node's curl too (column "Node curl (TLS 1.2)") and recommends this when only it works; OpenSSL's alert 80 now reads "TLS broken off".

### Added — Trivy's CVE database delivered by KubeEZ
- prod's network test: mirror.gcr.io and ghcr.io failed from pods and nodes, with the classic handshake too ("TLS broken off" — a firewall breaking TLS 1.3, which Go programs like Trivy use; curl with TLS 1.2 worked). New source **KubeEZ database server, delivered by KubeEZ**: the KubeEZ server downloads the database (the OCI artifact, from ghcr.io or mirror.gcr.io) from its own network, checks its sha256 digest, keeps a copy for 6 hours, and serves it at `/api/trivy-db/<cluster>.<key>/db.tar.gz` (a key signed per cluster, no session). The cluster's database server loads it with busybox wget (TLS 1.2) and serves it for 12 hours, then loads it again; a failed load keeps the last good database (also for the air-gapped file).
- The network test tries KubeEZ too, and recommends it when no registry works but KubeEZ does.

### Added — Image scanning that works on on-premises networks
- **KubeEZ database server** (`kubeez-trivy-db`, the default for Trivy Operator): instead of every scan pod downloading Trivy's 138 MB CVE database from the internet, one server in the cluster downloads it and keeps it current, and the scans ask it (Trivy's ClientServer mode, the chart's own Trivy image — already on the nodes). Settings → **Database & network**: HTTPS proxy and no-proxy list; **company CA certificate** (trusted on top of the public ones — TLS inspection); **classic TLS handshake** (`GODEBUG=tlsmlkem=0`: some firewalls drop Go's post-quantum key share and answer "remote error: tls: internal error" while curl on the node works — prod, mirror.gcr.io and ghcr.io alike); **download from the node's network** (pods cannot get out: pod network, NAT, MTU); **your registry**; or **a database file** on your network for **air-gapped** clusters (`db.tar.gz`, loaded by an init container, `--skip-db-update`). Each scan pod downloading it itself remains an option.
- **Test the network** (Security page, `POST /api/clusters/:id/security/network-test`, operators and admins): two short-lived pods (pod network, node network) try mirror.gcr.io, ghcr.io, your registry (and your file) with the normal and the classic TLS handshake using the same Trivy binary as the scans, against a tag that does not exist (nothing is downloaded). Each failure is named (TLS broken off, certificate not trusted, proxy refused, name not found, no answer), KubeEZ recommends the settings that work, and **Apply these Trivy settings** applies them. Proxy / CA / registry / file can be tried before saving them; the recommendation (it carries them) is shown only to who may apply it.
- The scanner box shows the database server and, when it is not ready, why (from its log).
- Add-on settings forms support multi-line fields (the CA certificate).

### Fixed — a failed database download is shown however long ago Trivy last tried
- trivy-operator retries a failed scan only after hours or days (prod: 29 Nov 17:37, then 4 Dec 06:05), so the last-15-minutes window missed it and the page said "Scanning has stopped → Repair", which cannot help. KubeEZ now reads the newest database error in the whole log of the running operator pod, says when it was ("Last tried 2 h ago"), and ignores it once an image was scanned after it.
- "tls: internal error" / "connection reset" adds: "A firewall or proxy on the network interrupts HTTPS to ghcr.io (TLS inspection or host filtering) — check from a node: curl -sv https://ghcr.io/v2/ -o /dev/null". When ghcr.io already fails, the advice is a registry of your own with a copy of the database (the docs show the `oras copy` commands).

### Fixed — Trivy rescans after a settings change; "scanning has stopped" is shown
- Applying Trivy Operator settings (or Repair) now restarts the operator. It does not restart by itself when its settings change, and it does not retry scans that already failed — on prod, after the database source was switched to ghcr.io, nothing was scanned again (1 of 38 images). After the restart it goes through every workload with the new settings.
- New scanner state **Scanning has stopped**: fewer than half of the running images scanned, no scan running or waiting, and no new result for 30 minutes → "Restart it: Add-ons → Trivy Operator → Repair". The "cannot download the database" error is read from the last 15 minutes of the operator's log (was 30), so it clears soon after the cause is fixed. CVE alerts and the deploy gate keep using the older results meanwhile.

### Fixed — Security: scans that fail at once are found; where the CVE database comes from
- On prod only 1 of the running images had been scanned after 40 minutes while the page said "Scanner is working": every scan pod failed in a second downloading Trivy's vulnerability database (`Get "https://mirror.gcr.io/v2/": remote error: tls: internal error`), and trivy-operator deletes such jobs, so nothing was pending or failed to see. KubeEZ now reads the operator's own log of the last 30 minutes: "Image scans are failing: the scan pods cannot download Trivy's vulnerability database from mirror.gcr.io (remote error: tls: internal error) … Let the nodes reach mirror.gcr.io over HTTPS, or choose another source" — also in the PDF; no "all clear" badge while nothing could be scanned.
- **Images scanned** shows coverage: "1 of 38" (the distinct images of running pods).
- Trivy Operator setting **Vulnerability database from**: mirror.gcr.io (default), **ghcr.io**, or **your own registry** (a mirror with aquasec/trivy-db:2 and aquasec/trivy-java-db:1) — the chart's `trivy.dbRegistry` / `dbRepository` / `javaDbRegistry` / `javaDbRepository`.

### Fixed — Apps (Helm): a failed deploy says why; add-on releases protected; clearer results
- **A failed install / upgrade says why.** Deploys used Helm's `--atomic` / `--rollback-on-failure`: Helm undid the change itself and the pods that knew why were gone, leaving "context deadline exceeded". KubeEZ now reads the release's pods first — state, the last log lines of the ones not ready (and of the crashed container), warning events — then puts the previous revision back (a failed new install is removed; a release that was already failed is left alone). The error says "… — the pod says: web-7d9f (web) keeps crashing (Error): panic: DATABASE_URL is not set. The previous revision was put back." and the job carries the details (**What the pods said** in the Apps tab; the CI webhook's job view too).
- **Wait time** per deploy: 1–30 minutes (10 by default) instead of a fixed 10.
- **Add-on releases** (ingress-nginx, argocd, flux, trivy-operator… — 30 add-ons) are marked "add-on" in the Apps list, and upgrade / roll back / uninstall / preview answer 409 `ADDON_RELEASE` pointing to Add-ons → Manage & logs: changing them here bypassed the add-on's settings, logins and updates (and could remove the ingress controller).
- A deploy that worked shows "Revision 3 deployed (podinfo-6.7.1, app 6.7.1)" and the chart's notes, not the last lines of Helm's JSON.
- **Upgrade** picks the repository that has the release's chart (it took the first repository).
- A release stuck in `pending-…` (an operation was cut off) or `failed` says what to do (roll back to the last good revision).

### Fixed — Security advice that fits who ships the image; Kubernetes' own roles apart
- **Fix first** said "Update registry.k8s.io/kube-scheduler" (prod). Kubernetes' own images (kube-apiserver, kube-controller-manager, kube-scheduler, kube-proxy, etcd, CoreDNS) change with a cluster upgrade, and an add-on's images with an add-on update — each image now says how it gets its fix ("Upgrade Kubernetes", "Update the ArgoCD add-on", or a newer image tag), on the page, in the PDF and in the images CSV (`how_to_fix`).
- **RBAC**: 53 "risky roles" on prod were mostly Kubernetes' own (cluster-admin, admin, edit, system:…) — risky by design and not yours to change. They are listed apart (folded) and not counted in "Risky roles (yours)"; the CSV marks them `built_in`. A role whose name is not a valid label value (`system:…`) showed as "?" — it now shows as a system: role with the report's name.

### Added — Security dashboard, fixes for every finding, CSV and PDF
- **Is the scanner working?** The Security tab starts with the Trivy Operator's state: running (version, pods ready), scans running / waiting / stuck / failed, the newest image scan, which scanners are on (vulnerabilities, misconfigurations, RBAC, secrets) and the severity it reports. Anything wrong → what and **Open Add-ons**.
- **Fix first:** the image updates that remove the most critical and high CVEs, each with the package upgrades (`golang.org/x/net 0.20.0 → 0.33.0`) and the workloads it fixes. For a CVE fixed on several branches ("1.2.12, 1.3.1") the nearest upgrade is suggested.
- New views: **Images** (one image, every workload that runs it, its package upgrades), **Misconfigurations** and **RBAC risks** (Roles and ClusterRoles from the operator's RBAC assessment, which KubeEZ did not show before) — each failed check with **Trivy's fix**; **Secrets** — images with passwords / keys left inside: where and how many only (the findings, which quote the secret, never leave the cluster node). Clickable summary cards and severity bars.
- **Download:** CSV per kind — vulnerabilities (every CVE, not only the first 40 per workload, with the advisory link), images and their fixes, misconfigurations, RBAC, secrets — for every plan (`GET /api/clusters/:id/security/export.csv?kind=`); a **PDF security report** on Pro (`GET /api/clusters/:id/security/report.pdf`, feature `securityReports`): scanner status, summary, what to fix first, critical / high CVEs, images, misconfigurations and RBAC with fixes, secrets. Members limited to namespaces get only theirs; every download is in the audit trail; CSV cells cannot run as spreadsheet formulas.

### Fixed — Security tab when the Trivy Operator is not running
- The Trivy Operator's reports stay in the cluster after the operator is removed or stops. The Security tab showed them as if current and, with only configuration checks left, said "Trivy runs … but no image has been scanned" (prod: the operator's Deployment was gone). It now checks the operator itself: not installed or 0 pods ready → "The Trivy Operator is not running (…). What is shown is from its last scans and is no longer updated", with **Open Add-ons** to repair it; no "no critical vulnerabilities" badge without results. Nothing left but its CRDs → "not installed" with the install hint.
- The list no longer has rows for objects with nothing to show — Services and NetworkPolicies that passed every check (23 of 43 rows on prod).

### Fixed — etcd snapshot times
- Snapshot names carry the time they were taken, and KubeEZ reads it back from the name (offsite retention, offsite-only snapshots in the list, the recovery wizard). The node wrote that time in its own time zone without saying which, the server read it as UTC and the page as the browser's time zone, so on a node set to UTC-8 an offsite-only snapshot showed up to a day off and sorted in the wrong place. Snapshots (manual, before a restore, before an upgrade) are now named in the node's own time **with its UTC offset** — `etcd-manual-20261129-210540-UTC0530.db` on an IST node, `…-073540-UTC-0800.db` on a UTC-8 node — and the server and the page read the exact moment from it, whatever time zone the node is in. The page shows snapshot times in the viewer's time zone with the zone named (e.g. "29 Nov 2026, 9:05 pm IST"). A name without an offset (older snapshots) is read as UTC.
- The Velero status and describe routes follow the `backup` feature flag like the other volume-backup routes.

### Added — GitOps finds the folder to deploy
- **New app → Find folders to deploy:** for a public GitHub or GitLab repository, KubeEZ lists the folders that hold Kubernetes manifests (Kustomize, Helm chart, plain YAML), best first, and says for each whether it will deploy: a skaffold.yaml or docker-compose file in the folder, a Kustomize component, cluster-wide objects (Namespace, ClusterRole, CRDs) or ResourceQuota that apps made here may not create, objects for another namespace, custom resources the cluster needs, a LoadBalancer Service that stays Progressing without MetalLB, a Helm chart chosen for Flux. Click a folder to use it (its namespace is filled in when its files name one). Nothing on the cluster is read or changed (`GET /api/clusters/:id/gitops/apps/paths`, needs gitops:create; optional `KUBEEZ_GITHUB_TOKEN` for GitHub's rate limit).

### Added — new Kubernetes versions find you
- Every 12 hours KubeEZ asks dl.k8s.io for new Kubernetes minor versions and the newest patch of each (`services/k8sReleases.js`, `GET /api/k8s/versions`). A new version is offered in the install wizard and under Upgrade once it has a final release and its pkgs.k8s.io packages — no KubeEZ update needed; it is marked **New** until KubeEZ ships with it. The support window (newest three) and the risk score follow it.
- **Upgrades go to the newest patch:** the upgrade installs the exact version, so it used to install x.y.0 without later security fixes. Upgrade now offers the next minor at its newest patch, and a newer patch of the current minor ("fixes for your version"). The install log page no longer lists skip-level or older versions.
- A cluster that can move up shows in the top bar's ✦ menu (`GET /api/k8s/updates`), and an alert goes out once per cluster and version (Alerts → "New Kubernetes version or patch"). Connected (imported) clusters are left out — they are upgraded with their own tooling.

### Security
- **Vendor Portal is for the vendor only.** It is shown, and `POST /api/license/generate` answers, only for a Super Admin listed in `KUBEEZ_VENDOR_ACCOUNTS` (empty = nobody, so a self-hosted customer's Super Admin never sees it; anyone else gets 404). The signing key is read from the data volume (`<data>/vendor-keys/private.pem` or `KUBEEZ_VENDOR_KEY_FILE`) and `scripts/vendor-keys` is excluded from the Docker image. Every key made is in the audit log.
- **Gateway Agent ran on Node.js 18** (end of life since April 2025, no more security fixes). The installers now use **Node.js 24.22.3 LTS**, check the download against its official SHA-256 before running it, replace an older portable Node of an earlier install, and use a system Node only when it is 22 or newer. The agent bundle targets Node 22.
- **Weak old passwords are flagged:** a password that does not meet the current rules (set before them) still signs in, but the console shows a red "Your password is too weak — change it now" banner on every page until it is changed.
- `qs` 6.16.0 → 6.16.2 (moderate DoS, via Express). `npm audit`: 0 vulnerabilities in backend and frontend.
- The control-plane virtual IP check refused 224–229 and 25x but not 230–249 (the pattern read `23d.` — a literal d).

### Removed — workspace feature switches
- The workspace **Features** page is gone: the server decides which features exist (`KUBEEZ_FEATURES`, or the Super Admin's new **Platform → Server features** page) and the plan decides who may use them. Switches saved earlier per workspace are ignored, so everything a workspace turned off is back on.
- `/installation/:id` now redirects to `/dashboard/:id` (one install page).
- **Fleet** moved to the Home group of the sidebar; the Gateway agents and Connection agents pages say how they differ.
- `deploy.sh` reads the domain from `KUBEEZ_DOMAIN` or `KUBEEZ_PUBLIC_URL` in `.env` instead of a fixed one.

### Changed — sidebar badges
- Security and Certificates badges count only what you have not seen yet: opening the tab clears them; a new critical CVE, or a certificate getting worse, brings them back. Per person, kept on the server.

### Changed — plans
- **Free runs one cluster for real:** 1 cluster, **5 nodes** (was 2 — a typical 3-node cluster could not even be added), 1 member. Registries, new GitOps apps, debug containers and Helm drift moved to Free; so did the add-ons Free features need (Explorer, Ingress, cert-manager, Trivy, Argo CD, Flux).
- **14-day Pro trial** for every new hosted workspace (`KUBEEZ_TRIAL_DAYS`, 0 = off): every feature and Pro limits; Free afterwards, nothing deleted. Its last 3 days and its end are shown in a banner (what gets locked, any Free limit the workspace is over) and in the top bar ("Trial ended · Upgrade").
- **Plan & usage** page: your plan, trial days left, usage against limits, and every feature and paid capability with ✓ or 🔒 Pro (`GET /api/billing/plan`). The top bar shows "Pro trial · N days left" / "Free · Upgrade".
- On Free, the deploy preview names images with critical vulnerabilities the Pro CVE gate would stop, and Certificates says Pro would have alerted.
- Plan numbers live in one place (`services/plans.js`); the nightly config backup now follows the workspace plan (it read the owner's stored plan).

### Fixed
- **A Degraded Argo CD app said nothing about why:** Argo CD 3 no longer keeps each resource's health in the Application. KubeEZ now checks the app's Deployments, StatefulSets, DaemonSets, HPAs, volume claims, pods, jobs and load balancers itself (one call per namespace, only for unhealthy apps) and lists the unhealthy ones with the reason — e.g. "HorizontalPodAutoscaler podinfo: FailedGetResourceMetric" when metrics-server is missing. The GitOps tab, the alerts and the AI explanation get it.
- **An Argo CD sync that kept failing showed no error:** Argo CD retries a failed sync and keeps it "Running" ("… Retrying attempt #5"), so KubeEZ showed only OutOfSync / Missing. It now shows **Failed** with Argo CD's message, alerts on it and AI explain works for it.
- **A broken Argo CD app looked fine:** when Argo CD cannot even build the app (e.g. "app path does not exist") it reports sync Unknown and health Healthy. KubeEZ now shows it as **Failed** with the reason, counts it, alerts on it, and AI explain works for it (it answered "in sync and healthy — nothing to explain").
- **An add-on that did not become ready said only "Available: 0/1"** — Helm removed the pods before anyone could see why. KubeEZ now reads the pods' last log lines and warning events first, puts the most telling line in the error ("the pod says: … x509 …"), and then rolls back or removes the install itself.
- **Metrics Server with "Verify kubelet certificates" on never became ready on kubeadm clusters** (self-signed kubelet certificates without IP SANs — prod waited 10 minutes, twice). The certificates are now checked against the cluster CA before installing, with a clear message to turn the option off.
- **AI explain still failed with free reasoning models** (OpenRouter nemotron on prod): they spent the whole token budget thinking and sent no answer at all. An answer that stops at the token limit empty (or with its JSON cut off) is now asked again at once with 3× the room (up to 8000 tokens), and that room is remembered for the model so the next question starts with it.
- **A new Argo CD app into a new namespace never synced** ("namespaces … not found"): its AppProject may not create cluster-wide objects, so Argo CD's CreateNamespace could not make the namespace. KubeEZ now creates it first (as for Flux apps).
- **Creating a GitOps app with a name already in use replaced the existing KubeEZ app** silently; it is now refused with a clear message.
- **Flux apps with revision HEAD followed `main`** even when the repository's default branch is another one (e.g. `master`), so they never became Ready. HEAD now means the repository's default branch (read from Git; `main` when it cannot be told).
- **AI answers in JSON (explain an incident or a GitOps app, deploy risk) were rejected** with some models ("not valid JSON"). The reader now skips reasoning blocks, prose with braces and trailing commas; an answer cut off at the token limit gets twice the room on the retry; and a rejected answer's start is kept in AI → Activity.
- **Upgrade safety check blocked a one-step upgrade** ("Unsupported control plane version jump" for 1.34 → 1.35): the Explorer reads the control plane one minor low on Kubernetes 1.34+. When KubeEZ's record says the target is the next minor, that blocker is dropped; the upgrade script still checks the real server version first. Real blockers (such as cgroup v1 nodes) stay.
- The node list shows each node's **kubelet version**, and warns when nodes run different versions (an upgrade that did not finish everywhere).
- **Security said nothing when Trivy never scanned an image:** trivy-operator replaces a stuck scan job every 5 minutes, so the 10-minute rule never fired. With no result at all, 2 minutes pending counts; and "configuration checks in, not one image scanned" now says so ("0 here does not mean safe"), without an all-clear badge.
- **Ask AI did not read the logs** when a name was written with spaces ("ingress-nginx controller" for ingress-nginx-controller), or when only the namespace of a single app was named ("check the payments logs").
- **A cluster showed "Installing" after every upgrade:** the upgrade saved its job (status pending, mode, logs, progress) onto the cluster, and Home counted it as not healthy. Job fields are kept out now, and existing records are repaired at start.
- **Security said "0 vulnerabilities" when Trivy could not scan:** a scan pod that cannot be scheduled for 10 minutes now shows a warning ("0 here does not mean safe", with the scheduler's reason); older results are marked out of date, and the sidebar no longer shows an all-clear badge.
- **Helm drift flagged trivy-operator** because the operator re-labels its own reports (`app.kubernetes.io/managed-by`); that label no longer counts as drift.
- **Backups tab took ~50 s** when the off-site storage could not be reached: the listing retried curl 3 × 15 s on every visit. It now makes one quick try (6 s) and remembers the result (5 min after a failure, 1 min after success); Refresh checks again.
- **Add-ons tab took ~25 s**: ~110 kubectl calls in a row for 30 add-ons. The namespaces are listed once and only add-ons that are there are looked at.
- **Delivery settings**: the Cluster lists (environments, freezes, deploy tokens, registries) were empty — the page asked a route that does not exist.
- **Chart lists of large repositories** (Bitnami: 28 MB index) took ~900 MB and blocked the server for ~10 s, so a 512 MB container restarted. Only the newest 30 versions of each chart are read now (~110 MB, the server stays responsive); two requests for the same repository share one read.
- **Helm on RHEL-family nodes**: `sudo` did not find a Helm installed in `/usr/local/bin` ("sudo: helm: command not found"), breaking Apps, Compare, Previews and Drift; KubeEZ now runs it by its full path.
- **A new sign-in on the same browser showed the previous person's Ask AI conversation** (and last cluster, installations). The browser now forgets them when someone else signs in or anyone signs out.
- **Free workspaces**: pages loaded Pro lists by themselves, so Delivery settings failed to load and an upgrade pop-up appeared without a click. Pro sections now show a "Pro — Upgrade" card on Free and load nothing; Pro buttons still ask to upgrade when clicked.
- **AI "No AI engine could answer right now"** hid the reason. It now says why in the engine's own words (e.g. OpenRouter: free-models-per-day used up) and where to fix it; a daily quota is no longer retried, the engine is paused with that reason.
- **Helm 4** (which KubeEZ installs) has no `helm list -a`: listing releases failed ("unknown shorthand flag: 'a'"), so Apps, Compare and Previews showed nothing, and uninstalling an add-on left its releases behind. Helm 3 and 4 both work now.

### Added
- Sidebar: every page once, a cluster switcher, folding groups, and count badges on Security and Certificates.

## [2.3.0] - 2026-11-02

Everything since 2.2.0 (about 250 changes). The built-in guide (Help → Docs) describes each feature.

### Added — shipping apps
- **Helm apps** per cluster: install / upgrade from the workspace's chart repositories with a server-side dry-run diff, roll back to any revision, values with secrets masked.
- **Delivery settings**: environments (protected = a second person for every deploy), chart repositories, change freezes (admin override with a reason), compare environments, **promotion pipeline**, **auto-rollback** of deploys that break their workload, registry pull secrets, cost prices.
- **Deploy tokens and CI webhook** (`POST /api/hooks/deploy`): one release per token, only the listed values; an optional commit gives the DORA **lead time for changes**.
- **Preview environments** per pull request or branch (UI and `POST/DELETE /api/hooks/preview`), removed by themselves when they expire.
- **Deploy from chat** (Slack / Telegram ChatOps): `deploy web 1.4.2 to staging`, confirmed with a code by the same person; only apps an admin allowed for that channel.
- **Deploy guards** on every deploy path: a **CVE gate** (Trivy reports) and an **image signature gate** (cosign, verified in the registry against the workspace's signing keys), warn or block.
- **Deploy risk**: a 0–100 score from the diff, the release history and open problems, explained by the connected AI.
- **Helm drift**: what was changed by hand, compared with `kubectl diff` against the deployed manifest; restore in one click; hourly alerts.

### Added — GitOps
- Argo CD and Flux apps on one list with sync, health and drift; **Sync now** / **Refresh**; alerts; **Explain with AI**.
- New **Argo CD apps** (own AppProject) and **Flux apps** (own namespace-only ServiceAccount), locked to one namespace, never pruned.
- **Promotions by pull request** on **GitHub, GitLab** (merge requests, sub-groups) **and Bitbucket**.

### Added — security & insight
- **Security** tab (Trivy Operator): vulnerabilities and misconfigurations per workload; alerts for new fixable critical CVEs; critical CVEs in the risk score; External Secrets status.
- **Certificates** tab (cert-manager): certificates by state and expiry, issuers, stuck ACME challenges, **Renew now** (`cert:renew`), alerts at 14 / 7 / 3 / 1 days.
- **Delivery** tab: DORA metrics (deployment frequency, change failure rate, recovery time, lead time).
- App metrics from Prometheus, **cost per app**, Hibernate / Wake (also on a schedule), debug containers, Argo Rollouts canaries, KEDA autoscaling wizard.
- Add-ons: External Secrets, Argo Rollouts, KEDA (30 add-ons in all).

### Added — platform
- **KubeEZ AI**: Ask AI from live cluster data in English / Hindi / Hinglish, bring your own AI (OpenRouter sign-in, cloud keys, or offline Ollama / vLLM / LM Studio), Install Doctor, incident explanations with dry-run fixes and undo, Create YAML, Fleet, Advisor, What changed, ChatOps in Slack and Telegram, MCP server, quality tests and model comparison, usage and budgets.
- **Connect existing clusters** (EKS, AKS, GKE, OKE, DOKS, LKE, k3s, RKE2, OpenShift…): KubeEZ agent, connect command or kubeconfig; read-only or full manage; node pools and upgrades through the cloud account; SSH for on-prem.
- **Team**: custom roles, per-cluster / per-label / per-namespace access, two-person approvals, temporary access, access review; sign-in with Google / GitHub and **SSO with any OpenID Connect provider** (`OIDC_*`).
- **Feature flags** (server-wide `KUBEEZ_FEATURES` and per workspace on the Features page) and **plan gating**: Free sees every feature, Pro and Enterprise include all of them.
- Compliance Center (CERT-In, DPDP, ISO 27001, CIS) with a tamper-evident audit trail; auto-healing 2.0; alert routing and escalation; safe etcd restore, disaster recovery and volume backups; KubeEZ Explorer; node shells; new themes.

### Changed
- Version numbers aligned: backend, frontend and `/api/config` report 2.3.0.
- Removing a GitOps app KubeEZ created now deletes everything it deployed too (Argo CD resources finalizer / Flux prune), so nothing is left to clean up by hand; "keep running" stays available.
- `.env.example` documents SSO (`OIDC_*`) and feature flags.
- Documentation rewritten in English for this version: README, SETUP, USER_GUIDE, FEATURES_EXPLAINED, TESTING_GUIDE, UI guide (UI_ENHANCEMENTS), engineering notes (IMPROVEMENTS), API (CI and ChatOps), and the in-app Docs.
- The Gateway Agent page's "connected" message is in English (it was Roman Hindi since 2.2.0).
- All other guides rewritten for this version: DEPLOY, DOCKER_GUIDE, DOCKER_QUICKSTART, REAL_INSTALLATION_GUIDE, SUDO_SETUP, MULTI_SITE_SETUP (host nginx now passes WebSockets for the Explorer and terminals), LICENSING_GUIDE, TROUBLESHOOTING, CLOUDFLARE_SETUP (Tunnel or proxied DNS) and CONTRIBUTING.

### Fixed
- `docker-compose.prod.yml` now passes `OIDC_*`, `KUBEEZ_FEATURES*`, `KUBEEZ_ALLOW_PRIVATE_SSH`, `ALERT_EMAILS_PER_DAY_*` and `AUDIT_RETENTION_DAYS` from `.env` to the backend — before, those settings had no effect in Docker.
- `docker-compose.yml` (development) takes `KUBEEZ_MODE` and `APP_SECRET` from `.env` instead of always running in SaaS mode.
- **Self-hosted licenses now set the plan.** An active license gives every workspace on the server its plan (Enterprise for `ENTERPRISE…` licenses, Pro for any other) — features including their background checks, backups, compliance reports, custom roles, approvals and alert channels — and its team seats (`maxMembers`, or no limit). Before, a license only raised the cluster and node limits, so Pro features worked only for the platform owner and Pro background checks never ran. Expired, foreign-signed or other-server licenses fall back to Free at once.
- License generator and vendor portal (a "Team seats per workspace" field) accept an optional seat count (`maxMembers`); the team page shows "∞" when there is no limit.

### Not yet verified
- Features added on 2026-10-30 and later are covered by automated tests with simulated clusters, registries and Git providers; they have not been run against real clusters yet.

---

## [2.2.0] - 2026-06-19

### Added
- 🚀 **Zero-Install Gateway Agent**: The agent script now automatically bundles its dependencies into a single `agent-bundle.js` using `esbuild`.
- 💻 **Portable Node.js Auto-Download**: The PowerShell/Bash installation script now automatically downloads a portable Node.js v18.20.2 binary if Node is not installed on the system. No manual Node.js installation required!
- 🔄 **Agent Refresh Button**: Added a manual refresh button to the Registered Agents UI to quickly poll agent online status.

### Changed
- 🌐 **Localized Gateway UI**: Translated Gateway Agent connection instructions into easy-to-understand Roman Hindi to improve user comprehension.
- 🎨 **Simplified Settings**: Removed the "System Health" monitoring tab from the Settings page to keep the admin interface clean and focused strictly on cluster management.
- 🧹 **UI Cleanups**: Removed unnecessary dummy data, GitHub links, and "Engineered by" footers to provide a premium SaaS look.
- ⚙️ **Nginx Proxy Updates**: Updated the Nginx proxy rules to properly route requests for the newly bundled `agent-bundle.js`.

---

## [2.1.0] - 2026-01-22

### Added
- 📚 Comprehensive API documentation (API.md)
- 🔧 Detailed troubleshooting guide (TROUBLESHOOTING.md)
- 🤝 Contributing guidelines (CONTRIBUTING.md)
- 📝 Changelog for version tracking
- 🔄 Backup service for cluster data
- 📊 Enhanced health check endpoints with detailed metrics
- 🛡️ Rate limiting middleware for API protection
- 📋 Request logging middleware
- 🎨 Toast notification system for better UX
- 🧪 Test infrastructure setup
- ⚙️ Additional Kubernetes add-ons support

### Fixed
- 🐛 Resolved all bugs in install-addons.sh script
- ✅ Added missing Prometheus NodePort service (port 30090)
- 🔢 Fixed step numbering in monitoring installation (1/5 through 5/5)
- ⏳ Added proper wait conditions for Prometheus readiness
- 🔒 Improved error handling with proper exit codes
- 🧹 Added cleanup trap for temporary files
- 📌 Pinned Grafana version to 10.2.3 (removed 'latest' tag)

### Changed
- 📦 Added resource limits for all deployments:
  - Prometheus: 400Mi-800Mi memory, 200m-500m CPU
  - Grafana: 128Mi-256Mi memory, 100m-200m CPU
  - Node Exporter: 64Mi-128Mi memory, 50m-100m CPU
  - Kube-State-Metrics: 128Mi-256Mi memory, 100m-200m CPU
- 🔐 Enhanced dashboard security with dual user roles (viewer + admin)
- 📖 Improved installation documentation

### Removed
- ❌ Incomplete logging add-on (replaced with helpful error message)

---

## [2.0.0] - 2026-01-20

### Added
- 🧠 Intelligent Self-Healing Engine
- 🔍 Smart diagnostics for common installation failures
- 🛠️ Auto-fix actions for DNS, package locks, swap, and Kubernetes resets
- 🎨 Glassmorphism UI with dark mode
- 📊 Live node monitoring with real-time metrics
- 🔌 WebSocket support for real-time updates
- 🔐 JWT authentication for API endpoints
- 📦 Add-on installation system (Ingress, Monitoring, Dashboard)
- 🌐 Multi-OS support (Ubuntu, CentOS, RHEL, Rocky Linux)
- 🎯 Wizard-based installation flow
- 💾 Persistent cluster state management
- 🔄 Automatic retry mechanism with recovery

### Changed
- Migrated from polling to WebSocket for real-time updates
- Improved error handling and user feedback
- Enhanced SSH connection management
- Optimized installation scripts for reliability

---

## [1.0.0] - 2026-01-15

### Added
- 🚀 Initial release of KubeEZ
- 📝 Basic Kubernetes cluster installation
- 🖥️ Simple web-based UI
- 🔧 SSH-based node management
- 📊 Basic cluster status monitoring
- 🐳 Docker Compose deployment
- 📖 Initial documentation (README, SETUP, DEPLOY guides)

---

## [Unreleased]

### Planned Features
- 🔄 Cluster upgrade automation
- 🌍 Multi-cloud support (AWS EKS, Azure AKS, GCP GKE)
- 🔌 Plugin system for extensibility
- 📊 Advanced analytics dashboard
- 🤖 AI-powered recommendations
- 💾 Backup and disaster recovery
- 🔐 Enhanced security features
- 📱 Mobile-responsive UI improvements
- 🧪 Comprehensive test coverage
- 🛠️ CLI tool for power users

---

## Version History

| Version | Release Date | Highlights |
|---------|-------------|------------|
| 2.2.0   | 2026-06-19  | Zero-Install Gateway Agent, UI cleanups |
| 2.1.0   | 2026-01-22  | Bug fixes, documentation, monitoring improvements |
| 2.0.0   | 2026-01-20  | Self-healing engine, WebSocket support |
| 1.0.0   | 2026-01-15  | Initial release |

---

## Migration Guides

### Upgrading from 2.0.0 to 2.1.0

No breaking changes. Simply pull the latest code and rebuild:

```bash
git pull origin master
docker-compose down
docker-compose up -d --build
```

**New Features Available:**
- Access enhanced health check at `/api/health/detailed`
- Check new API documentation in API.md
- Use troubleshooting guide for common issues

---

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for details on how to contribute to KubeEZ.

---

## Links

- [GitHub Repository](https://github.com/ckmine11/Universal-K8s-Installer)
- [Issue Tracker](https://github.com/ckmine11/Universal-K8s-Installer/issues)
- [Documentation](./README.md)
