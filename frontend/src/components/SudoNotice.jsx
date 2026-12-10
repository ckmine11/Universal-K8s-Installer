// Logins other than root: KubeEZ needs sudo without a password on the nodes. It says what it
// changes, and the person decides (off: they set it up themselves — the install says how).
export default function SudoNotice({ nodes, checked, onChange }) {
    const users = [...new Set(nodes.map(n => String(n.username || '').trim()).filter(u => u && u !== 'root'))]
    if (!users.length) return null
    return (
        <label className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-500/[0.06] p-4 text-sm cursor-pointer">
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1" />
            <span className="text-slate-300">
                <b className="text-white">Let KubeEZ set up sudo for {users.join(', ')}</b><br />
                Installing needs root. For {users.length > 1 ? 'these logins' : 'this login'} KubeEZ adds <code className="font-mono text-amber-200">/etc/sudoers.d/kubeez-{users.length > 1 ? '<user>' : users[0]}</code> (sudo without a password) on each node,
                using the password you entered — sent to sudo on its input, never in a command line. The rule is removed when you delete the cluster in KubeEZ.
                Untick to add it yourself: <code className="font-mono text-amber-200">echo '{users[0]} ALL=(ALL) NOPASSWD:ALL' | sudo tee /etc/sudoers.d/kubeez-{users[0]}</code>
            </span>
        </label>
    )
}
