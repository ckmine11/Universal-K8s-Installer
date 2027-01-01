// Copy text → did it work? The browser's clipboard exists only on https (and
// localhost): a KubeEZ opened over plain http on a LAN copies the old way.
export async function copyText(text) {
    try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(String(text)); return true } } catch { /* refused: the old way */ }
    const box = document.createElement('textarea')
    box.value = String(text); box.setAttribute('readonly', ''); box.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    const back = document.activeElement
    document.body.appendChild(box)
    try { box.select(); return !!document.execCommand?.('copy') } catch { return false } finally { box.remove(); back?.focus?.() }
}
