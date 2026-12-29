# KubeEZ launch posts

Ready to copy and paste. Change anything that doesn't sound like you: honest and personal beats polished.

The launch promo code below is **LAUNCH30** (30% off, first 100 customers). To turn it on, put this in the server's `.env` and redeploy:

```
KUBEEZ_COUPONS=LAUNCH30:30:100:2027-03-31
```

Share it as a link, and it is applied at checkout automatically: **https://k8scluster.space/?coupon=LAUNCH30**

---

## Product Hunt

**Name:** KubeEZ

**Tagline (max 60 characters):**
> Kubernetes on your own servers, calm as a cloud

Other options:
- "Production Kubernetes on your servers — no DevOps team"
- "Install, upgrade, back up and heal Kubernetes for you"

**Description (max 260 characters):**
> KubeEZ installs production Kubernetes on servers you own — or connects EKS, AKS, GKE and k3s — then upgrades, backs up, heals and audits them for you. Alerts on Telegram/Slack, Helm apps, GitOps, AI help. Free for 1 cluster.

**Topics:** Developer Tools, DevOps, SaaS, Open Source / Cloud Infrastructure (pick the 3 closest).

**Gallery (in this order):**
1. The 2-minute demo video.
2. The landing page hero.
3. The live cluster install log.
4. Pulse, the overview of all clusters.
5. An alert on the phone (Telegram) next to the incident in KubeEZ.
6. The Plans page.

**Maker's first comment (post it right after launching):**

> Hi Product Hunt 👋 I'm Chandan, the maker of KubeEZ.
>
> I kept seeing the same thing: small teams and agencies want to run Kubernetes on their own servers (cheaper, their data stays with them), but setting it up and keeping it healthy needs a DevOps person they don't have. Managed Kubernetes is easy, but it's expensive and ties you to one cloud.
>
> So I built KubeEZ. You give it SSH access to a few Linux servers and it installs a production-ready cluster, showing every step live. Then it does the night-shift work:
> - **upgrades** Kubernetes node by node
> - **backs up** etcd and volumes, encrypted, to your own storage
> - **heals** common failures and opens an incident for the rest
> - **alerts** you on Telegram, Slack, Teams, WhatsApp or email
> - **audits** clusters against CIS, ISO 27001, CERT-In and the DPDP Act
>
> Already on EKS, AKS, GKE or k3s? Connect those clusters too, for one console for everything. Private servers need no open port (a small agent connects out).
>
> **Free for one cluster**, and new workspaces get **Pro free for 14 days**. For Product Hunt: **30% off Pro with LAUNCH30**, for as long as you stay subscribed.
>
> How we protect your servers: https://k8scluster.space/security
>
> I'd love your honest feedback, especially what would stop you from trying it. I'm here all day to answer questions. 🙏

**On launch day:**
- Launch at 12:01 am Pacific time, which is 1:31 pm in India. Tuesday to Thursday works best.
- Reply to every comment within the hour.
- Share the Product Hunt link with friends and ask them to **leave a real comment**, not just an upvote. Never pay for upvotes; Product Hunt removes them.

---

## Hacker News — Show HN

HN readers are developers. Be plain and technical, never use marketing words, and say what is hard or unfinished.

**Title (max 80 characters):**
> Show HN: KubeEZ – production Kubernetes on your own servers, then day-2 for you

**URL:** https://k8scluster.space

**Text (post it as the first comment):**

> Hi HN, I'm Chandan. KubeEZ is a console that installs Kubernetes (kubeadm) on Linux servers you own over SSH, and then keeps running the day-2 work: upgrades node by node, etcd and volume backups (encrypted off-site, you hold the key), auto-healing for common failures, alerts, and compliance scans.
>
> Why: small teams and agencies I talked to wanted their own servers for cost and data-location reasons, but nobody on the team wanted to own kubeadm upgrades and etcd restores at 2 am.
>
> Some details:
> - Install: Ubuntu, Debian, Rocky and RHEL; choice of CNI; add-ons (ingress, cert-manager, monitoring, storage, S3). A failed install can be resumed from the failed step.
> - Private networks: a small Gateway Agent connects out over wss, so no inbound port is opened. SSH host keys are pinned; a changed key stops everything until an admin approves.
> - Existing clusters: connect EKS, AKS, GKE, k3s or OpenShift; it starts read-only.
> - Credentials are stored with AES-256-GCM; the audit log is hash-chained; terminal sessions are just-in-time and recorded. Security write-up: https://k8scluster.space/security
> - AI help is optional and uses your own engine (OpenAI, Anthropic, or a local model); secrets are removed before anything is sent.
>
> What it isn't (yet): no SOC 2, and no built-in TOTP 2FA. Use Google/GitHub sign-in with 2FA for now. It's a small project, so it has rough edges.
>
> Free for one cluster with up to 5 nodes, no card. Pro is $49/month for 10 clusters.
>
> I'd really like to hear where it breaks, what you'd never trust a tool like this with, and what's missing.

**Tips:**
- Post between 8 and 10 am US Eastern time on a weekday.
- Never ask people to upvote on HN; the post gets flagged. Just share the link.
- Answer the critical comments calmly and in detail. That's what earns trust on HN.

---

## LinkedIn

> After months of building, KubeEZ is live today 🚀
>
> If your team runs (or wants to run) Kubernetes on your own servers, you know the hard part isn't the install. It's everything after: upgrades, backups, 2 am alerts, audits.
>
> KubeEZ installs production Kubernetes on servers you own, or connects your EKS / AKS / GKE / k3s clusters, and then:
> ✅ upgrades them node by node
> ✅ backs them up, encrypted, to your own storage
> ✅ heals common failures and alerts you on Telegram, Slack, Teams or WhatsApp
> ✅ maps every cluster to CIS, ISO 27001, CERT-In and the DPDP Act
>
> Free for one cluster. Launch offer: 30% off Pro with LAUNCH30.
> 👉 https://k8scluster.space/?coupon=LAUNCH30
>
> Made in India 🇮🇳. I'd love your feedback, and please share it with a DevOps friend who'd find it useful.
>
> #Kubernetes #DevOps #CloudNative #SaaS #StartupIndia

Attach the 2-minute video natively (upload it, don't link to YouTube); LinkedIn shows uploaded videos to more people.

---

## Reddit (r/kubernetes, r/devops, r/selfhosted, r/homelab)

Read each subreddit's rules first: some allow self-promotion only on certain days or in a weekly thread. Write as a builder asking for feedback, not as an advert. Post in one subreddit a day, not all at once.

**Title:**
> I built a tool that installs Kubernetes on your own servers and handles the day-2 work (upgrades, backups, alerts). Looking for honest feedback

**Text:**

> I've been working on KubeEZ: you point it at a few Linux servers over SSH and it installs a kubeadm cluster with a live log of every step. After that it keeps doing the boring-but-critical parts: node-by-node upgrades, etcd and volume backups (encrypted off-site, you hold the key), auto-healing for common failures, and alerts to Telegram, Slack or email.
>
> Servers behind NAT work through an outbound-only agent (no open ports). You can also connect existing EKS, GKE, AKS or k3s clusters, read-only at first.
>
> It's free for one cluster with up to 5 nodes, which is plenty for a homelab. I'm mostly looking for feedback:
> - what would stop you from trusting a tool like this with your servers?
> - what's missing for your setup?
>
> Security write-up: https://k8scluster.space/security
> Site: https://k8scluster.space
>
> Happy to answer anything about how it works.

For r/selfhosted and r/homelab, lead with the free plan and the "your data stays on your servers" angle.

---

## X / Twitter thread

1. KubeEZ is live 🚀 Kubernetes on your own servers, calm as a cloud. It installs production k8s on servers you own, or connects EKS/AKS/GKE/k3s, then upgrades, backs up, heals and audits it for you. 🧵 [2-minute video]
2. Add servers → pick a version and add-ons → watch every step live. A few minutes later: a production-ready cluster you own. Failed halfway? Resume from that step.
3. Then the night shift: node-by-node upgrades, encrypted off-site backups (you hold the key), auto-healing, and alerts on Telegram, Slack, Teams or WhatsApp.
4. Private network? A tiny agent connects out over TLS, so you open no ports. Credentials are encrypted, the audit trail is tamper-evident, and terminal sessions are recorded. → k8scluster.space/security
5. Free for 1 cluster. Pro is $49/month, and less in India 🇮🇳. Launch offer: 30% off with LAUNCH30 → https://k8scluster.space/?coupon=LAUNCH30

---

## Launch-week checklist

- [ ] The site, the legal pages and /security are live; sign-up works; you've done a real ₹ payment test.
- [ ] `KUBEEZ_COUPONS=LAUNCH30:30:100:2027-03-31` is set, and https://k8scluster.space/?coupon=LAUNCH30 shows "30% off" on the Plans page.
- [ ] Email works (SMTP set), so the welcome email arrives, and replies go to your inbox.
- [ ] The 2-minute video is uploaded (YouTube, unlisted is fine) and the GIF/screenshots are ready.
- [ ] **Day 1:** Product Hunt (early morning US time), then LinkedIn and X the same day.
- [ ] **Day 2:** Show HN.
- [ ] **Days 3–6:** one subreddit a day.
- [ ] Every day: reply to everyone, write down every bug and every "I wish it had…", and fix the top one.
