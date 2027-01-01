import { useState, useRef, useEffect } from 'react'
import { Copy, Check } from 'lucide-react'
import { copyText } from '../../utils/copyText'

// Copies text and says so — or that it did not work (then: select and copy by hand).
export default function CopyButton({ text, label = 'Copy', className = 'kz-btn-ghost !py-1.5 !text-xs', ariaLabel }) {
    const [state, setState] = useState(null)   // null | 'ok' | 'failed'
    const timer = useRef(null)
    useEffect(() => () => clearTimeout(timer.current), [])
    const copy = async () => {
        setState(await copyText(typeof text === 'function' ? text() : text) ? 'ok' : 'failed')
        clearTimeout(timer.current); timer.current = setTimeout(() => setState(null), 2500)
    }
    return (
        <button type="button" onClick={copy} className={className} aria-label={ariaLabel} title={state === 'failed' ? 'The browser did not allow it — select the text and press Ctrl+C' : undefined}>
            {state === 'ok' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            {state === 'ok' ? 'Copied' : state === 'failed' ? 'Press Ctrl+C' : label}
        </button>
    )
}
