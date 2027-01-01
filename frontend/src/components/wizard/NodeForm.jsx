import { useId, useState } from 'react'
import { Eye, EyeOff, Trash2, Server, Cpu } from 'lucide-react'
import NodeVerificationCard from '../NodeVerificationCard'
import SshKeyInput from '../SshKeyInput'

export const nodeReady = (n) => !!n.verified && ['ready', 'ready-with-warnings'].includes(n.verificationResult?.status)

// One server of the cluster: its address, its login, and the check before the
// install. The same card for a control-plane, a worker and a node that is
// already in the cluster (scale) — `badge` says which.
export default function NodeForm({ node, type, index, title, badge, onChange, onRemove, onVerify }) {
    const [show, setShow] = useState(false)
    const id = useId()
    const Icon = type === 'master' ? Server : Cpu
    const set = (field) => (e) => onChange(type, index, field, e.target.value)
    return (
        <section aria-label={title} data-ready={nodeReady(node) || undefined} className="kz-node">
            <div className="flex items-center gap-3">
                <span aria-hidden="true" className="kz-hexcell" data-on={nodeReady(node) ? 'ready' : node.ip ? 'set' : undefined}><Icon className="w-4 h-4" /></span>
                <div className="min-w-0 flex-1">
                    <h4 className="truncate text-sm font-semibold text-white">{title}</h4>
                    <p className="truncate text-xs text-slate-500">{node.hostname || node.ip || 'No address yet'}</p>
                </div>
                {badge && <span className="kz-chip shrink-0 text-slate-300">{badge}</span>}
                {onRemove && (
                    <button type="button" aria-label="Remove this node" title="Remove this node" onClick={() => onRemove(type, index)}
                        className="shrink-0 rounded-xl p-2.5 text-slate-500 hover:bg-red-500/10 hover:text-red-400 transition-colors"><Trash2 className="w-4 h-4" /></button>
                )}
            </div>
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                    <label htmlFor={`${id}-ip`} className="kz-label">IP address</label>
                    <input id={`${id}-ip`} type="text" placeholder={type === 'master' ? 'e.g. 192.168.1.100' : 'e.g. 192.168.1.101'} className="kz-input font-mono"
                        value={node.ip} onChange={set('ip')} spellCheck={false} autoComplete="off" />
                </div>
                <div>
                    <label htmlFor={`${id}-user`} className="kz-label">SSH username</label>
                    <input id={`${id}-user`} type="text" placeholder="root" className="kz-input font-mono"
                        value={node.username} onChange={set('username')} spellCheck={false} autoComplete="off" />
                </div>
                <div>
                    <label htmlFor={`${id}-pw`} className="kz-label">SSH password</label>
                    <div className="relative">
                        <input id={`${id}-pw`} type={show ? 'text' : 'password'} placeholder={node.hasPassword ? 'Saved — leave empty to keep it' : 'SSH password'}
                            className="kz-input !pr-12" value={node.password} onChange={set('password')} autoComplete="new-password" />
                        <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:text-white">
                            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                    </div>
                </div>
                <div>
                    <span className="kz-label">Or an SSH private key</span>
                    <SshKeyInput value={node.sshKey} onChange={(v) => onChange(type, index, 'sshKey', v)} />
                </div>
            </div>
            <NodeVerificationCard node={node} nodeType={type} index={index} onVerify={onVerify} />
        </section>
    )
}
