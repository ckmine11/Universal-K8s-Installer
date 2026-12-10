# Root and sudo on cluster servers

*Version 2.3.0 · December 2026.* KubeEZ installs and runs Kubernetes on your servers as root. This page explains how it gets root, and what to do when it cannot.

---

## 1. What KubeEZ needs

Every automation script (install, join, upgrade, backups, add-ons) runs with root rights on the node. You can give KubeEZ either:

| Login | What happens |
|---|---|
| **root** (password or SSH key) | Nothing else to set up. |
| **A normal user with a password** | KubeEZ sets up **passwordless sudo** for that user on the first connection — the wizard says so first, and you can turn it off and do it yourself (see below). |
| **A normal user with an SSH key** (no password) | KubeEZ cannot set it up — do it once by hand (section 3), or connect as root. |

The same applies to every server of a cluster, and to SSH added later to an imported on-prem cluster.

---

## 2. What KubeEZ does automatically

**You decide first.** When a node in the install wizard (step 2, Nodes) uses a login other than `root`, the wizard shows **Let KubeEZ set up sudo for &lt;user&gt;**: what it changes, the file, and that the file is removed with the cluster. It is ticked by default. Untick it and KubeEZ writes nothing — the install stops with the one command to run yourself (section 3).

When it connects as a user other than `root` and is allowed to, KubeEZ:

1. checks `sudo -n true` — if it works, nothing changes;
2. otherwise uses the password you entered once to write `/etc/sudoers.d/kubeez-<user>` with `<user> ALL=(ALL) NOPASSWD:ALL` and mode `0440`;
3. checks `sudo -n true` again.

**The password never appears in a command line.** It goes to `sudo -S` on the command's **input** (stdin), so other users of the node cannot see it in `ps` or `/proc`, and it is not stored on the node. A node whose sudo requires a terminal (`Defaults requiretty`) gets one for that command only. User names are checked (letters, digits, `.`, `_`, `-`) before they go into the sudoers file. Through a **Gateway Agent**, the agent must be recent enough to pass the password on its input — an older one is never handed it (reinstall the agent: one command, same token).

**Deleting the cluster removes the rule.** When you delete a cluster in KubeEZ, it signs in to each of its non-root nodes and runs `sudo -n rm -f /etc/sudoers.d/kubeez-<user>` — unless another cluster of your workspace still uses the same node. This runs in the background after the delete; a node that cannot be reached keeps its file, and the server log says so (`[Cleanup] … remove /etc/sudoers.d/kubeez-<user> by hand`).

---

## 3. Doing it by hand

On each server, as the user KubeEZ will use (you type the sudo password once):

```bash
echo "$(whoami) ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/kubeez-$(whoami)
sudo chmod 0440 /etc/sudoers.d/kubeez-$(whoami)
sudo visudo -c        # must say the files are parsed OK
```

Or copy and run the helper from this repository, which does the same with checks:

```bash
scp backend/src/automation/setup-passwordless-sudo.sh <user>@<server>:/tmp/
ssh <user>@<server> 'bash /tmp/setup-passwordless-sudo.sh'
```

### Check it

```bash
ssh <user>@<server> 'sudo -n true && sudo -n whoami'    # prints: root — with no password prompt
```

---

## 4. Problems

| You see | Fix |
|---|---|
| "… needs sudo without a password, and you chose to set that up yourself" | You unticked **Let KubeEZ set up sudo** in the wizard: run the command from the message once on that server (section 3), then retry. |
| "This Gateway Agent is too old to hand the sudo password to the node safely" | Reinstall the agent from **Gateway Agents** (same token), or set up sudo by hand (section 3). |
| `sudo: a terminal is required to read the password` or `a password is required` | Passwordless sudo is not set up: section 3, or connect as root. |
| "needs sudo without a password, and KubeEZ has no password to set that up (SSH key login)" | You used an SSH key for a normal user — run the command from the message once on that server. |
| "Cannot configure passwordless sudo for user …" | The password is wrong, or the user is not allowed to use sudo at all. Add the user to the `sudo` group (Ubuntu / Debian) or `wheel` (RHEL family) as root, then retry. |
| `/etc/sudoers.d/kubeez-… is world writable` | `sudo chmod 0440 /etc/sudoers.d/kubeez-<user>` |
| Still asks for a password | A later rule in `/etc/sudoers` overrides it — check with `sudo -l`; files in `/etc/sudoers.d` with a `.` or `~` in the name are ignored. |

---

## 5. Security note

Passwordless sudo means anyone who can sign in as that user is root on the server. That is the same power KubeEZ needs to run Kubernetes. Keep it to the one user KubeEZ uses, and protect that login (SSH keys, no shared passwords). KubeEZ removes the file when you delete the cluster (section 2); if the node was unreachable then, or the server leaves KubeEZ another way, remove it yourself:

```bash
sudo rm /etc/sudoers.d/kubeez-<user>
```

KubeEZ also checks each node's **SSH host key** before it sends a password: the first connection records it, and a node that later shows another key is refused before any login is sent. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md#ssh-host-key-changed).
