// The welcome email: first steps, the Pro trial when the workspace has one,
// links to the console, and a person to reply to.
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.KUBEEZ_PUBLIC_URL = 'https://k8scluster.example/'
const { welcomeEmail, supportEmail } = await import('../src/utils/accountEmails.js')

const NOW = Date.parse('2027-01-01T00:00:00Z')

test('with a trial: days left, end date, steps with links, reply to a person', () => {
    const m = welcomeEmail({ username: 'alice<b>', subscription: { plan: 'FREE', trialEndsAt: '2027-01-15T00:00:00Z' } }, { now: NOW })
    assert.match(m.subject, /Welcome to KubeEZ/)
    assert.equal(m.replyTo, supportEmail())
    assert.match(m.text, /Pro free for 14 days \(until 15 January 2027\)/)
    assert.match(m.text, /https:\/\/k8scluster\.example\/connect/)
    assert.match(m.text, /https:\/\/k8scluster\.example\/agents/)
    assert.match(m.text, /reply to this email/)
    assert.match(m.html, /Pro is free for 14 days/)
    assert.match(m.html, /href="https:\/\/k8scluster\.example\/security"/)
    // the username is escaped in HTML
    assert.ok(m.html.includes('alice&lt;b&gt;'))
    assert.ok(!m.html.includes('alice<b>'))
})

test('without a trial (or an ended one): no trial lines', () => {
    for (const subscription of [{ plan: 'FREE' }, { plan: 'FREE', trialEndsAt: '2026-12-01T00:00:00Z' }, undefined]) {
        const m = welcomeEmail({ username: 'bob', subscription }, { now: NOW })
        assert.doesNotMatch(m.text, /Pro free for/)
        assert.doesNotMatch(m.html, /Pro is free for/)
        assert.match(m.text, /Where to start/)
    }
})
