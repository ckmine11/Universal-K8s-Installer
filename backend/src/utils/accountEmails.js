import crypto from 'crypto'
import { getMailer, mailConfigured, mailFrom, mailError } from './mailer.js'

// Account emails (welcome, team invite, reset code, password changed) in one
// KubeEZ look. Sending is best effort where noted: a missing or failing mail
// server never blocks sign-up.

const siteUrl = () => (process.env.KUBEEZ_PUBLIC_URL || process.env.FRONTEND_URL || '').replace(/\/+$/, '')
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function layout({ heading, intro, body = '', button, footer, preheader = '' }) {
    const btn = button?.url
        ? `<p style="margin:28px 0"><a href="${esc(button.url)}" style="background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block">${esc(button.label)}</a></p>`
        : ''
    return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f5f7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#0b101a;border-radius:14px 14px 0 0;padding:20px 28px">
    <span style="color:#ffffff;font-size:20px;font-weight:800;letter-spacing:.5px">Kube<span style="color:#60a5fa">EZ</span></span>
    <span style="color:#94a3b8;font-size:12px;margin-left:8px">Kubernetes made easy</span>
  </div>
  <div style="background:#ffffff;border-radius:0 0 14px 14px;padding:28px;color:#1f2937;font-size:15px;line-height:1.6">
    <h2 style="margin:0 0 12px;font-size:20px;color:#111827">${heading}</h2>
    <p style="margin:0 0 12px">${intro}</p>
    ${body}
    ${btn}
    <p style="margin:24px 0 0;color:#6b7280;font-size:12px">${footer || 'You get this email because of your KubeEZ account.'}</p>
  </div>
</div></body></html>`
}

const li = (items) => `<ol style="margin:8px 0 0 18px;padding:0">${items.map(i => `<li style="margin:6px 0">${i}</li>`).join('')}</ol>`

// Where people write for help (also the welcome email's Reply-To)
export const supportEmail = () => process.env.KUBEEZ_SUPPORT_EMAIL || 'trenddecoded769@gmail.com'

/**
 * The first email after sign-up: what to do first, the Pro trial if the
 * workspace has one, and a person to write to.
 */
export function welcomeEmail(user, { now = Date.now() } = {}) {
    const url = siteUrl()
    const name = esc(user.username)
    const help = supportEmail()
    const trialEnds = user.subscription?.trialEndsAt ? Date.parse(user.subscription.trialEndsAt) : NaN
    const trialDays = Number.isFinite(trialEnds) && trialEnds > now ? Math.ceil((trialEnds - now) / 864e5) : 0
    const trialDate = trialDays ? new Date(trialEnds).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
    const link = (path, label) => url ? `<a href="${esc(url + path)}" style="color:#2563eb">${label}</a>` : label

    const steps = [
        ['Add your first cluster', `<b>Deploy a new cluster</b> on your own servers (Ubuntu, Debian, Rocky, RHEL…) — add the nodes, pick the version, watch every step live. Already run one on EKS, AKS, GKE or k3s? ${link('/connect', '<b>Connect it</b>')} instead.`],
        ['Servers in a private network?', `Start a ${link('/agents', '<b>Gateway Agent</b>')} there — it connects out to KubeEZ, so no inbound port is opened.`],
        ['Turn on alerts', 'Get told on Telegram, Slack, Teams, WhatsApp or email when something breaks — before your users notice.'],
        ['Explore', `Apps with Helm, GitOps, backups, security scans, costs and Ask AI. The ${link('/docs', 'guide')} shows each in a few minutes.`],
    ]
    const textSteps = [
        `1. Add your first cluster: deploy a new one on your servers, or connect EKS / AKS / GKE / k3s${url ? ` (${url}/connect)` : ''}.`,
        `2. Servers in a private network? Start a Gateway Agent${url ? ` (${url}/agents)` : ''} — no inbound port needed.`,
        '3. Turn on alerts: Telegram, Slack, Teams, WhatsApp or email.',
        `4. Explore apps, GitOps, backups, security scans and Ask AI${url ? ` — guide: ${url}/docs` : ''}.`,
    ]
    return {
        subject: 'Welcome to KubeEZ — your first cluster in a few minutes',
        replyTo: help,
        text: [
            `Hi ${user.username},`, '',
            'Welcome to KubeEZ! Your account is ready.', '',
            ...(trialDays ? [`Your workspace has Pro free for ${trialDays} days (until ${trialDate}): every feature, no card needed. After that it stays on Free unless you upgrade — nothing is deleted.`, ''] : []),
            'Where to start:', ...textSteps, '',
            `Stuck anywhere, or missing something? Just reply to this email (or write to ${help}). I read every message and I'm happy to help you set up your first cluster.`, '',
            'Chandan', 'Founder, KubeEZ', '',
            `Your username: ${user.username}`,
            ...(url ? [`Sign in: ${url}`, `How we protect your servers: ${url}/security`] : []), '',
            'If you did not create this account, you can ignore this email.',
        ].join('\n'),
        html: layout({
            preheader: trialDays ? `Pro is free for ${trialDays} days — here is where to start.` : 'Your account is ready — here is where to start.',
            heading: `Welcome to KubeEZ, ${name} 👋`,
            intro: 'Your account is ready. KubeEZ installs, upgrades, backs up and watches Kubernetes on <b>your own servers</b> — from one console, without a DevOps team.',
            body: (trialDays ? `<div style="margin:16px 0;padding:12px 14px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46"><b>Pro is free for ${trialDays} days</b> (until ${esc(trialDate)}) — every feature, no card needed. After that your workspace stays on Free unless you upgrade; nothing is deleted.</div>` : '')
                + `<p style="margin:16px 0 0;font-weight:bold">Where to start</p>`
                + li(steps.map(([t, d]) => `<b>${t}</b><br><span style="color:#374151">${d}</span>`))
                + `<p style="margin:20px 0 0">Stuck anywhere, or missing something? <b>Just reply to this email</b>. I read every message and I'm happy to help you set up your first cluster.</p>`
                + `<p style="margin:12px 0 0">Chandan<br><span style="color:#6b7280">Founder, KubeEZ</span></p>`
                + `<p style="margin:16px 0 0;color:#6b7280;font-size:13px">Your username: <b>${name}</b>${url ? ` · ${link('/security', 'How we protect your servers')}` : ''}</p>`,
            button: url ? { url: `${url}/`, label: 'Open KubeEZ' } : null,
            footer: 'If you did not create this account, you can ignore this email.'
        })
    }
}

export function memberAddedEmail(user, { addedBy, role }) {
    const url = siteUrl()
    const roleText = { admin: 'Admin — everything in the workspace', operator: 'Operator — manage clusters, add-ons and backups', viewer: 'Viewer — read-only' }[role] || role
    return {
        subject: `${addedBy} added you to their KubeEZ workspace`,
        text: [
            `Hi ${user.username},`, '',
            `${addedBy} created a KubeEZ account for you.`,
            `Username: ${user.username}`, `Role: ${roleText}`, '',
            `Sign in${url ? ` at ${url}` : ''} with the password ${addedBy} gives you — or use "Forgot Password?" on the sign-in page to choose your own.`
        ].join('\n'),
        html: layout({
            preheader: "Your username, role and how to sign in.",
            heading: 'You were added to a KubeEZ workspace',
            intro: `<b>${esc(addedBy)}</b> created a KubeEZ account for you.`,
            body: `<table style="margin:8px 0;border-collapse:collapse;font-size:14px">
                <tr><td style="padding:4px 16px 4px 0;color:#6b7280">Username</td><td><b>${esc(user.username)}</b></td></tr>
                <tr><td style="padding:4px 16px 4px 0;color:#6b7280">Role</td><td>${esc(roleText)}</td></tr></table>
                <p style="margin:12px 0 0">Sign in with the password ${esc(addedBy)} gives you — or use <b>Forgot Password?</b> on the sign-in page to choose your own.</p>`,
            button: url ? { url: `${url}/`, label: 'Sign in to KubeEZ' } : null,
            footer: 'If you were not expecting this, tell the workspace admin or ignore this email.'
        })
    }
}

export function resetCodeEmail(user, code) {
    return {
        subject: 'Your KubeEZ password reset code',
        text: `Hi ${user.username},\n\nYour KubeEZ password reset code is: ${code}\n\nIt is valid for 15 minutes. If you did not ask for this, ignore this email — your password stays the same.`,
        html: layout({
            preheader: "Use this code within 15 minutes to reset your password.",
            heading: 'Reset your password',
            intro: `Hi <b>${esc(user.username)}</b>, use this code on the KubeEZ sign-in page:`,
            body: `<div style="background:#f4f4f5;padding:14px 20px;text-align:center;letter-spacing:10px;font-size:30px;font-weight:800;color:#111827;border-radius:10px;margin:8px 0">${esc(code)}</div>
                <p style="margin:8px 0 0;color:#6b7280;font-size:13px">Valid for 15 minutes and for one use.</p>`,
            footer: 'If you did not ask for this, ignore this email — your password stays the same.'
        })
    }
}

export function verifyEmailCode(user, code) {
    return {
        subject: 'Confirm your email for KubeEZ',
        text: `Hi ${user.username},\n\nYour KubeEZ email confirmation code is: ${code}\n\nIt is valid for 15 minutes. If you did not sign up for KubeEZ, ignore this email.`,
        html: layout({
            preheader: "Enter this code to finish creating your workspace.",
            heading: 'Confirm your email',
            intro: `Hi <b>${esc(user.username)}</b>, enter this code on the KubeEZ page to finish creating your workspace:`,
            body: `<div style="background:#f4f4f5;padding:14px 20px;text-align:center;letter-spacing:10px;font-size:30px;font-weight:800;color:#111827;border-radius:10px;margin:8px 0">${esc(code)}</div>
                <p style="margin:8px 0 0;color:#6b7280;font-size:13px">Valid for 15 minutes and for one use.</p>`,
            footer: 'If you did not sign up for KubeEZ, ignore this email — no account is opened without this code.'
        })
    }
}

export function passwordChangedEmail(user) {
    const url = siteUrl()
    return {
        subject: 'Your KubeEZ password was changed',
        text: `Hi ${user.username},\n\nThe password of your KubeEZ account was just changed with a reset code, and all other sessions were signed out.\n\nIf this was not you, reset your password again right away and tell your workspace admin.`,
        html: layout({
            preheader: "All other sessions were signed out.",
            heading: 'Your password was changed',
            intro: `Hi <b>${esc(user.username)}</b>, the password of your KubeEZ account was just changed with a reset code, and all other sessions were signed out.`,
            body: '<p style="margin:12px 0 0"><b>Not you?</b> Reset your password again right away and tell your workspace admin.</p>',
            button: url ? { url: `${url}/`, label: 'Open KubeEZ' } : null
        })
    }
}

/** Send now and throw on failure (reset codes — the user waits for it). */
// Headers that help mail land in the inbox: a reply address, and a unique ID
// so Gmail never folds two reset codes into one thread.
export async function sendAccountEmail(to, mail) {
    const replyTo = process.env.EMAIL_REPLY_TO || undefined
    return getMailer().sendMail({
        from: mailFrom(), to, replyTo, ...mail,
        headers: { 'X-Entity-Ref-ID': crypto.randomUUID(), 'Auto-Submitted': 'auto-generated', ...(mail.headers || {}) }
    })
}

/** Fire and forget (welcome, invites, notices) — never blocks the caller. */
export function sendAccountEmailLater(to, mail, what) {
    if (!to || !mailConfigured()) return
    sendAccountEmail(to, mail).catch(e => console.error(`[auth] ${what} email failed:`, mailError(e)))
}
