// The look of every page — public pages and the console:
//   zen   (default) warm off-white, acid-lime accent, monospace headings
//   dark  the near-black "Midnight" look
// Stored per browser; set on <html> before the first paint (main.jsx), so a
// page never flashes the other theme. `light` (the earlier light theme) is
// shown as zen.
export const THEMES = ['zen', 'dark']
const KEY = 'kz-theme'

export function getTheme() {
    try { const t = localStorage.getItem(KEY); return t === 'dark' ? 'dark' : 'zen' } catch { return 'zen' }
}

export function applyTheme(theme = getTheme()) {
    const el = document.documentElement
    if (theme === 'dark') { delete el.dataset.theme; delete el.dataset.skin }
    else { el.dataset.theme = 'light'; el.dataset.skin = 'zen' }   // zen = the light palette + the lime skin
    el.style.colorScheme = theme === 'dark' ? 'dark' : 'light'
}

export function setTheme(theme) {
    try { localStorage.setItem(KEY, theme) } catch { }
    applyTheme(theme)
    window.dispatchEvent(new CustomEvent('kz-theme', { detail: theme }))
}

// The accent colour, on top of either theme (theme-accent.css). '' = the theme's own
// (iris on Midnight, lime on Zen). Stored per browser, set before the first paint too.
export const ACCENTS = [
    { key: '', label: 'Default', swatch: { dark: '#8069fb', zen: '#d4f53c' } },
    { key: 'ocean', label: 'Ocean', swatch: { dark: '#3b82f6', zen: '#93c5fd' } },
    { key: 'teal', label: 'Teal', swatch: { dark: '#14b8a6', zen: '#5eead4' } },
    { key: 'fuchsia', label: 'Fuchsia', swatch: { dark: '#d946ef', zen: '#f0abfc' } },
    { key: 'sunset', label: 'Sunset', swatch: { dark: '#f97316', zen: '#fdba74' } }
]
const ACCENT_KEY = 'kz-accent'

export function getAccent() {
    try { const a = localStorage.getItem(ACCENT_KEY) || ''; return ACCENTS.some(x => x.key === a) ? a : '' } catch { return '' }
}

export function applyAccent(accent = getAccent()) {
    const el = document.documentElement
    if (accent) el.dataset.accent = accent; else delete el.dataset.accent
}

export function setAccent(accent) {
    try { localStorage.setItem(ACCENT_KEY, accent) } catch { }
    applyAccent(accent)
    window.dispatchEvent(new CustomEvent('kz-accent', { detail: accent }))
}
