import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Download, Terminal } from 'lucide-react'
import CopyButton from '../ui/CopyButton'

const INK = { error: 'text-red-300', warning: 'text-amber-200', success: 'text-emerald-300' }
const line = (l) => `[${l.at}] ${l.message}`

// The live log. It follows the newest line until you scroll up in it; only the
// box scrolls, never the page.
export default function JobLog({ logs, running, name }) {
    const box = useRef(null)
    const [follow, setFollow] = useState(true)
    const [only, setOnly] = useState(false)
    const problems = logs.filter(l => l.level === 'error' || l.level === 'warning')
    const shown = only ? problems : logs
    useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight }, [shown.length, follow])
    const save = () => {
        const url = URL.createObjectURL(new Blob([logs.map(line).join('\n')], { type: 'text/plain' }))
        const a = Object.assign(document.createElement('a'), { href: url, download: `${name || 'kubeez'}-log.txt` })
        a.click(); URL.revokeObjectURL(url)
    }
    return (
        <section aria-label="Live log" className="kz-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-5 py-3.5">
                <Terminal className="w-4 h-4 text-blue-300" />
                <h2 className="text-base font-semibold text-white">Log</h2>
                <span className="text-xs tabular-nums text-slate-500">{logs.length} lines</span>
                <div className="ml-auto flex items-center gap-2">
                    {problems.length > 0 && (
                        <button type="button" aria-pressed={only} onClick={() => setOnly(o => !o)} className="kz-btn-ghost !px-3 !py-1.5 !text-xs">
                            {only ? 'Show all lines' : `Only problems (${problems.length})`}
                        </button>
                    )}
                    {logs.length > 0 && <CopyButton text={logs.map(line).join('\n')} label="Copy" />}
                    {logs.length > 0 && <button type="button" onClick={save} aria-label="Download the log" title="Download the log" className="kz-btn-ghost !px-2.5 !py-1.5"><Download className="w-3.5 h-3.5" /></button>}
                </div>
            </div>
            <div className="relative">
                <div ref={box} role="log" tabIndex={0} aria-label="Log lines" onScroll={e => { const b = e.currentTarget; setFollow(b.scrollHeight - b.scrollTop - b.clientHeight < 40) }}
                    className="terminal kz-dark h-[420px] overflow-y-auto !border-x-0 !border-b-0 px-5 py-4 text-[12.5px] leading-6">
                    {shown.map((l, i) => (
                        <div key={i} className={`break-words ${INK[l.level] || 'text-slate-300'}`}><span className="mr-3 select-none text-slate-500">{l.at}</span>{l.message}</div>
                    ))}
                    {!logs.length && <p className="py-10 text-center text-slate-500">{running ? 'Waiting for the first line…' : 'No log for this job.'}</p>}
                </div>
                {!follow && <button type="button" onClick={() => setFollow(true)} className="kz-btn-primary absolute bottom-4 right-5 !px-3 !py-1.5 !text-xs"><ArrowDown className="w-3.5 h-3.5" /> Newest</button>}
            </div>
        </section>
    )
}
