// A number that counts up to its value when it appears (and glides to a new
// value when it changes). Anything that is not a plain number is shown as is.
// No animation under prefers-reduced-motion.
import { useEffect, useRef, useState } from 'react'

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export default function CountUp({ value, duration = 900 }) {
    const target = typeof value === 'number' && Number.isFinite(value) ? value : null
    const [shown, setShown] = useState(target == null || reduced() ? target : 0)
    const from = useRef(target == null || reduced() ? target : 0)

    useEffect(() => {
        if (target == null) return
        if (reduced()) { from.current = target; setShown(target); return }
        const start = performance.now(), a = from.current ?? 0
        let raf
        const step = (now) => {
            const t = Math.min(1, (now - start) / duration)
            const v = a + (target - a) * (1 - Math.pow(1 - t, 3))   // ease-out cubic
            from.current = v
            setShown(t < 1 ? v : target)
            if (t < 1) raf = requestAnimationFrame(step)
        }
        raf = requestAnimationFrame(step)
        return () => cancelAnimationFrame(raf)
    }, [target, duration])

    if (target == null) return value ?? null
    if (shown === target) return target   // at rest: exactly the value given
    return Number.isInteger(target) ? Math.round(shown) : shown.toFixed(1)
}
