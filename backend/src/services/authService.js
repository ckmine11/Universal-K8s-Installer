import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../utils/cryptoUtils.js';
import { randomUUID as uuidv4 } from 'crypto';
import { mailConfigured, mailError } from '../utils/mailer.js';
import { welcomeEmail, resetCodeEmail, passwordChangedEmail, verifyEmailCode, sendAccountEmail, sendAccountEmailLater } from '../utils/accountEmails.js';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { DATA_DIR } from '../utils/paths.js';
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { SESSION_SECONDS } from '../utils/sessionTtl.js'
import { licensedPlan } from './licensePlan.js'
import { passwordProblem } from '../utils/passwordPolicy.js'
import { newSubscription, effectiveSubscription, PLAN_LIMITS } from './plans.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


const USERS_FILE = path.join(DATA_DIR, 'users.json');
const REVOKED_FILE = path.join(DATA_DIR, 'revoked-sessions.json');
const JWT_SECRET = getJwtSecret();
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
// bcrypt hash of a random string — compared against when the username does not exist
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
const MAX_RESET_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;   // 10 wrong passwords within 15 minutes lock the account for 15 minutes
const hashResetCode = (code) => crypto.createHash('sha256').update(code).digest('hex');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

const RESET_RESEND_MS = 60 * 1000;   // one reset email per account per minute
const CODES_PER_HOUR = 5;   // emailed codes per account and hour: nobody's inbox is flooded, a code is not guessed by asking for new ones
const UNCONFIRMED_KEPT_MS = 24 * 3600 * 1000;   // a sign-up never confirmed holds its name and email this long
const RESET_TICKET_TTL_MS = 10 * 60 * 1000;   // to set the password after the code was verified

class AuthService {
    constructor() {
        this.users = [];
        this._failures = new Map(); // username → { count, until } (login lockout)
        this.loadUsers();
        this._revoked = this._loadRevoked(); // sha256(token) → expiry (ms): signed-out sessions
    }

    // ─── Signed-out sessions ──────────────────────────────────────────
    // A token stays valid until it expires (JWT_EXPIRES_IN, default 24h); signing out lists its hash
    // here until then, so a copied token stops working at once. Kept on disk
    // (survives a restart), pruned as the tokens expire.
    _loadRevoked() {
        try {
            const now = Date.now();
            return new Map(Object.entries(JSON.parse(fs.readFileSync(REVOKED_FILE, 'utf8'))).filter(([, exp]) => exp > now));
        } catch { return new Map(); }
    }
    _tokenHash(token) { return crypto.createHash('sha256').update(String(token)).digest('hex'); }
    isRevoked(token) { return this._revoked.size > 0 && this._revoked.has(this._tokenHash(token)); }
    revokeToken(token) {
        const d = jwt.decode(String(token || ''));
        if (!d?.exp) return;
        const now = Date.now();
        for (const [h, exp] of this._revoked) if (exp <= now) this._revoked.delete(h);
        this._revoked.set(this._tokenHash(token), d.exp * 1000);
        try { writeFileAtomicSync(REVOKED_FILE, JSON.stringify(Object.fromEntries(this._revoked)), { mode: 0o600 }); } catch (e) { console.error('Could not save signed-out sessions:', e.message); }
    }

    loadUsers() {
        try {
            if (fs.existsSync(USERS_FILE)) {
                const data = fs.readFileSync(USERS_FILE, 'utf8');
                this.users = JSON.parse(data);

                // Quick migration: Ensure all existing users have an orgId
                let modified = false;
                this.users.forEach((u) => {
                    if (!u.orgId) {
                        u.orgId = uuidv4();
                        modified = true;
                    }
                });
                // Legacy self-hosted data from before roles existed: make the first
                // account Super Admin ONLY if there is none at all. Never in SaaS —
                // there a deleted first account would hand the platform to a customer.
                if (process.env.KUBEEZ_MODE !== 'saas' && this.users.length && !this.users.some(u => u.role === 'superadmin')) {
                    this.users[0].role = 'superadmin';
                    modified = true;
                }
                if (modified) this.saveUsers();
            }
        } catch (error) {
            console.error('Error loading users:', error);
            this.users = [];
            // not "a new server": nobody may run the first setup over the real accounts, and nothing is written over the file
            this._unreadable = true;
        }
    }

    saveUsers() {
        if (this._unreadable) throw Object.assign(new Error('The server\'s account file (users.json) cannot be read. Nothing was changed — restore it from a server backup and restart KubeEZ.'), { status: 500, code: 'STORE_UNREADABLE' });
        writeFileAtomicSync(USERS_FILE, JSON.stringify(this.users, null, 2));
    }

    isSetupRequired() {
        if (process.env.KUBEEZ_MODE === 'saas') {
            return false;
        }
        if (this._unreadable) return false;
        return this.users.length === 0;
    }

    // { setup: true } only from the one-time /api/auth/setup of a self-hosted
    // server — that first account becomes the platform Super Admin. Every other
    // sign-up is the admin of its own new workspace. SaaS Super Admins are made
    // with scripts/make-superadmin.js, never by signing up.
    async registerUser(username, password, email, { setup = false, verified = false } = {}) {
        email = email ? String(email).trim() : email;
        const clash = () => this.users.filter(u => u.username.toLowerCase() === username.toLowerCase() || (u.email && email && u.email.toLowerCase() === email.toLowerCase()));
        // a sign-up nobody confirmed for a day never was an account: its name and email are free again
        const stale = (u) => u.emailVerified === false && !(Date.now() - Date.parse(u.createdAt) < UNCONFIRMED_KEPT_MS);
        const refuse = () => {
            const taken = clash().filter(u => !stale(u));
            if (!taken.length) return;
            if (taken.every(u => u.emailVerified === false)) throw new Error('A sign-up with this username or email is waiting for its code. Sign in with it to get a new code, or use "Forgot password" to choose another password.');
            throw new Error('Username or email is already taken');
        };
        refuse();

        const hashedPassword = await bcrypt.hash(password, 10);
        refuse();   // again: someone else may have signed up with it meanwhile
        const gone = new Set(clash());
        if (gone.size) this.users = this.users.filter(u => !gone.has(u));

        // Every new registration is a Tenant Admin with a unique orgId
        // BUT the very first user is the Global Super Admin
        const role = (setup && this.users.length === 0 && process.env.KUBEEZ_MODE !== 'saas') ? 'superadmin' : 'admin';
        const orgId = uuidv4();

        const newUser = {
            id: uuidv4(),
            orgId,
            username,
            email,
            password: hashedPassword,
            role,
            // hosted: Free with a Pro trial (services/plans.js); self-hosted: the license decides
            subscription: newSubscription({ trial: process.env.KUBEEZ_MODE === 'saas' && role !== 'superadmin' }),
            createdAt: new Date().toISOString(),
            // a password sign-up confirms its email first when this server can send email
            ...(!setup && !verified && mailConfigured() ? { emailVerified: false } : verified ? { emailVerified: true } : {})
        };

        this.users.push(newUser);
        this.saveUsers();
        if (newUser.emailVerified === false) {
            try { await this.sendVerificationCode(newUser, { force: true }); }
            catch (e) { this.users = this.users.filter(u => u.id !== newUser.id); this.saveUsers(); throw e; }
            return null;   // no session until the email is confirmed
        }
        sendAccountEmailLater(email, welcomeEmail(newUser), 'welcome');

        return this.generateToken(newUser);
    }

    // ─── Email confirmation (password sign-ups) ───────────────────────
    // Same rules as the reset code: random 6 digits, only the hash stored,
    // 15 minutes, 5 tries, a new code at most once a minute.
    async sendVerificationCode(user, { force = false } = {}) {
        if (!user || user.emailVerified !== false) return true;
        if (!force && user.verifyRequestedAt && Date.now() - user.verifyRequestedAt < RESET_RESEND_MS) return true;
        if (!this._mayEmailCode(user)) return true;
        const code = crypto.randomInt(100000, 1000000).toString();
        Object.assign(user, { verifyCode: hashResetCode(code), verifyCodeExpiry: Date.now() + RESET_CODE_TTL_MS, verifyAttempts: 0, verifyRequestedAt: Date.now() });
        this.saveUsers();
        try {
            await sendAccountEmail(user.email, verifyEmailCode(user, code));
        } catch (error) {
            Object.assign(user, { verifyCode: undefined, verifyCodeExpiry: undefined, verifyAttempts: undefined, verifyRequestedAt: undefined });
            this.saveUsers();
            console.error('[auth] verification email failed:', mailError(error));
            throw Object.assign(new Error('The confirmation email could not be sent right now. Please try again in a few minutes.'), { code: 'MAIL_FAILED' });
        }
        return true;
    }

    /** Counts one more emailed code for this account; false when it had enough in the last hour. */
    _mayEmailCode(user) {
        const recent = (user.codesSent || []).filter(t => Date.now() - t < 3600e3);
        if (recent.length >= CODES_PER_HOUR) return false;
        user.codesSent = [...recent, Date.now()];
        return true;
    }

    async resendVerification(identifier) {
        return this.sendVerificationCode(this.findByLogin(identifier));
    }

    /** The emailed code is right → the email is confirmed and the person is signed in. */
    verifyEmail(identifier, code) {
        const user = this.findByLogin(identifier);
        const invalid = Object.assign(new Error('Wrong or expired code — check the latest email, or send a new code.'), { code: 'BAD_CODE' });
        if (!user || user.emailVerified !== false || !user.verifyCode || !(user.verifyCodeExpiry > Date.now())) throw invalid;
        const given = Buffer.from(hashResetCode(String(code ?? '').trim()), 'hex');
        const stored = Buffer.from(user.verifyCode, 'hex');
        if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
            user.verifyAttempts = (user.verifyAttempts || 0) + 1;
            const left = MAX_RESET_ATTEMPTS - user.verifyAttempts;
            if (left <= 0) {
                Object.assign(user, { verifyCode: undefined, verifyCodeExpiry: undefined, verifyAttempts: undefined });
                this.saveUsers();
                throw Object.assign(new Error('Too many wrong codes — this code no longer works. Send a new code.'), { code: 'CODE_BURNED' });
            }
            this.saveUsers();
            throw Object.assign(invalid, { attemptsLeft: left });
        }
        Object.assign(user, { emailVerified: true, emailVerifiedAt: new Date().toISOString(), verifyCode: undefined, verifyCodeExpiry: undefined, verifyAttempts: undefined, verifyRequestedAt: undefined, lastLoginAt: new Date().toISOString() });
        this.saveUsers();
        sendAccountEmailLater(user.email, welcomeEmail(user), 'welcome');
        return this.generateToken(user);
    }

    // ─── Sign in with Google / GitHub ─────────────────────────────────
    // The provider has checked the email. A linked identity signs in; else an
    // account with that email is linked (the provider proved the person owns
    // it); else a new workspace is opened — only where sign-up is open.
    async signInWithProvider({ provider, subject, email, name }, { allowSignup }) {
        const sub = String(subject);
        let user = this.users.find(u => u.oauth?.[provider] === sub);
        if (!user && email) {
            user = this.users.find(u => u.email && u.email.toLowerCase() === String(email).toLowerCase());
            if (user) {
                user.oauth = { ...(user.oauth || {}), [provider]: sub };
                if (user.emailVerified === false) {
                    // whoever signed up with this email never proved it is theirs: their password must not
                    // open the account of the person who just did
                    Object.assign(user, {
                        emailVerified: true, emailVerifiedAt: new Date().toISOString(), verifyCode: undefined, verifyCodeExpiry: undefined, verifyAttempts: undefined,
                        password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10), passwordSet: false, passwordVersion: (user.passwordVersion || 0) + 1
                    });
                    sendAccountEmailLater(user.email, welcomeEmail(user), 'welcome');
                }
            }
        }
        if (!user) {
            if (this.isSetupRequired()) throw Object.assign(new Error('This server is not set up yet.'), { code: 'SETUP_REQUIRED' });
            if (!allowSignup) throw Object.assign(new Error('There is no KubeEZ account with that email here, and sign-up is closed. Ask your administrator to add you.'), { code: 'SIGNUP_CLOSED' });
            const base = (String(name || '').trim() || String(email).split('@')[0]).toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 24) || 'user';
            const first = base.length >= 3 ? base : `${base}-user`;
            let username = first;
            for (let i = 2; this.users.some(u => u.username.toLowerCase() === username.toLowerCase()); i++) username = `${first}-${i}`;
            await this.registerUser(username, crypto.randomBytes(32).toString('hex'), email, { verified: true });
            user = this.users.find(u => u.username === username);
            user.oauth = { [provider]: sub };
            user.passwordSet = false;   // signs in with the provider (or sets one with "forgot password")
        }
        if (user.isSuspended) throw Object.assign(new Error('This account is suspended. Contact your administrator.'), { code: 'SUSPENDED' });
        user.lastLoginAt = new Date().toISOString();
        this.saveUsers();
        return this.generateToken(user);
    }

    // Enterprise sign-in (OIDC): the person joins the configured workspace with
    // the role their identity-provider groups give. The role follows the groups
    // at every sign-in — except for the workspace owner and the platform admin.
    async signInWithSso({ provider, subject, email, name, orgId, role }) {
        const sub = String(subject);
        if (!orgId || !this.getOrgOwner(orgId)) throw Object.assign(new Error('Single sign-on is not linked to a workspace on this server.'), { code: 'NO_WORKSPACE' });
        if (role === 'none') throw Object.assign(new Error('Your account is not in a group that may use KubeEZ. Ask your administrator.'), { code: 'NO_ROLE' });
        if (!['admin', 'operator', 'viewer'].includes(role)) throw Object.assign(new Error('Single sign-on gives an unknown role.'), { code: 'NO_ROLE' });
        let user = this.users.find(u => u.oauth?.[provider] === sub);
        if (!user && email) {
            user = this.users.find(u => u.email && u.email.toLowerCase() === String(email).toLowerCase());
            // never sign into an account of another workspace through this workspace's identity provider
            if (user && user.orgId !== orgId) throw Object.assign(new Error('This email belongs to an account in another workspace.'), { code: 'OTHER_WORKSPACE' });
            if (user) user.oauth = { ...(user.oauth || {}), [provider]: sub };
        }
        if (!user) {
            const base = (String(name || '').trim() || String(email).split('@')[0]).toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 24) || 'user';
            const first = base.length >= 3 ? base : `${base}-user`;
            let username = first;
            for (let i = 2; this.users.some(u => u.username.toLowerCase() === username.toLowerCase()); i++) username = `${first}-${i}`;
            try { user = await this.createTeamMember(orgId, username, crypto.randomBytes(32).toString('hex'), email, role); }
            catch (e) { throw Object.assign(new Error(/seat limit/i.test(e.message) ? `${e.message.replace(/ Upgrade your plan.*$/, '')} — ask your administrator to free a seat or raise the limit.` : e.message), { code: /seat limit/i.test(e.message) ? 'SEATS' : 'FAILED' }); }
            Object.assign(user, { oauth: { [provider]: sub }, passwordSet: false, emailVerified: true, emailVerifiedAt: new Date().toISOString(), createdVia: provider });
        } else if (user.role !== 'superadmin' && this.getOrgOwner(orgId)?.id !== user.id && user.role !== role && !String(user.role).startsWith('custom:')) {
            user.role = role;   // custom roles set in KubeEZ are kept
        }
        if (user.isSuspended) throw Object.assign(new Error('This account is suspended. Contact your administrator.'), { code: 'SUSPENDED' });
        user.lastLoginAt = new Date().toISOString();
        this.saveUsers();
        return this.generateToken(user);
    }

    async createTeamMember(adminOrgId, username, password, email, role = 'viewer') {
        email = email ? String(email).trim() : email;
        const free = () => {
            if (this.users.some(u => u.username.toLowerCase() === username.toLowerCase() || (u.email && email && u.email.toLowerCase() === email.toLowerCase()))) throw new Error('Username or email is already taken');
        };
        free();

        // Validate role — only assignable workspace roles are allowed here
        // (custom roles — 'custom:<id>' — are checked against the workspace's roles by the route)
        const allowedRoles = ['admin', 'operator', 'viewer'];
        if (!allowedRoles.includes(role) && !/^custom:[a-f0-9]{12}$/.test(role)) {
            throw new Error(`Invalid role. Choose one of: ${allowedRoles.join(', ')}`);
        }

        // Enforce the plan's team-member seat limit (counts ALL users in the org)
        const seat = () => {
            const maxMembers = this.seatLimit(adminOrgId)
            if (maxMembers != null && this.users.filter(u => u.orgId === adminOrgId).length >= maxMembers) {
                throw new Error(`Team seat limit reached (${maxMembers}). Upgrade your plan to add more members.`)
            }
        }
        seat()

        const hashedPassword = await bcrypt.hash(password, 10);
        free(); seat();   // again: two at the same moment must not both get the last seat or the same name

        const newUser = {
            id: uuidv4(),
            orgId: adminOrgId,
            username,
            email,
            password: hashedPassword,
            role,
            subscription: { plan: 'MEMBER', maxClusters: 0, maxNodes: 0 },
            createdAt: new Date().toISOString()
        };

        this.users.push(newUser);
        this.saveUsers();
        return newUser;
    }

    async registerAdmin(username, password, email) {
        return this.registerUser(username, password, email);
    }

    // An account by what people type on the login page: the username (any
    // case) or the email address. Usernames and emails are unique ignoring case.
    findByLogin(identifier) {
        const id = String(identifier || '').trim();
        if (!id) return null;
        const lower = id.toLowerCase();
        return this.users.find(u => u.username === id)
            || this.users.find(u => u.username.toLowerCase() === lower)
            || (id.includes('@') ? this.users.find(u => u.email && u.email.toLowerCase() === lower) : null)
            || null;
    }

    async login(username, password) {
        if (this._unreadable) throw Object.assign(new Error('The server\'s account file cannot be read — nobody can sign in until the administrator restores it (see the server log).'), { code: 'STORE_UNREADABLE' });
        const name = String(username || '').trim().slice(0, 254)
        const user = this.findByLogin(name);
        // one counter per account, whether the username or the email was typed
        const lockKey = (user ? user.username : name).toLowerCase();

        // Per-account lockout: 10 wrong passwords → 15 minutes (on top of the
        // per-IP limit, which a distributed attack would get around)
        const now = Date.now();
        const f = this._failures.get(lockKey) || { count: 0, until: 0, at: now };
        if (f.until > now) {
            throw new Error('Too many failed attempts for this account. Try again in 15 minutes.');
        }
        // counted before the comparison: many tries sent at the same moment do not slip through
        if (now - f.at > LOCK_MS) f.count = 0;   // old mistakes are forgotten
        f.at = now; f.count += 1;
        if (f.count >= 10) { f.until = now + LOCK_MS; f.count = 0; }
        // names that do not exist are counted too: keep the list small
        if (this._failures.size > 5000) for (const [k, v] of this._failures) if (now - v.at > LOCK_MS) this._failures.delete(k);
        this._failures.set(lockKey, f);

        // Always run one bcrypt comparison, so the response time does not reveal
        // whether the username exists
        const isMatch = await bcrypt.compare(String(password || ''), user ? user.password : DUMMY_HASH);
        if (!user || !isMatch) throw new Error('Wrong username or password');
        this._failures.delete(lockKey);
        if (user.isSuspended) throw new Error('This account is suspended. Contact your administrator.');
        // unconfirmed sign-up: said only after the password was right
        if (user.emailVerified === false) throw Object.assign(new Error('Confirm your email first — enter the code we emailed you.'), { code: 'EMAIL_UNVERIFIED', identifier: user.username });

        user.lastLoginAt = new Date().toISOString();   // inactive accounts show up in the compliance report
        // a password from before the current rules (or set by hand) still works, but
        // the console asks to change it until it is; never stored, only the verdict
        if (passwordProblem(String(password))) user.weakPassword = true; else delete user.weakPassword;
        this.saveUsers();
        return this.generateToken(user);
    }

    generateToken(user) {
        return jwt.sign(
            { id: user.id, username: user.username, email: user.email, role: user.role, orgId: user.orgId, pv: user.passwordVersion || 0 },
            JWT_SECRET,
            { expiresIn: SESSION_SECONDS }
        );
    }

    // Set a new password. Sessions issued before this moment stop working
    // (a leaked password or an admin reset logs everyone else out).
    async setPassword(user, plain) {
        user.password = await bcrypt.hash(plain, 10);
        delete user.passwordSet;    // (false: an account that only signed in with Google / GitHub / SSO)
        delete user.weakPassword;   // set through the policy (passwordProblem) — no longer weak
        user.passwordChangedAt = Math.floor(Date.now() / 1000);
        user.passwordVersion = (user.passwordVersion || 0) + 1;   // every older session ends, even one from the same second
        this.saveUsers();
    }

    verifyToken(token) {
        try {
            const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
            if (this.isRevoked(token)) return null;   // signed out
            const user = this.getUserById(decoded.id);
            if (!user || user.isSuspended) {
                return null;
            }
            if ((decoded.pv || 0) !== (user.passwordVersion || 0) || (user.passwordChangedAt && decoded.iat < user.passwordChangedAt)) {
                return null; // issued before the last password change
            }
            // Authorize with the CURRENT stored role/org — not the values baked
            // into the token — so demotions and role changes apply immediately.
            return {
                ...decoded,
                username: user.username,
                email: user.email,
                role: user.role,
                orgId: user.orgId,
                clusterAccess: Array.isArray(user.clusterAccess) ? user.clusterAccess : [],
                aiAccess: user.aiAccess || 'none'
            };
        } catch (error) {
            console.error('JWT Verification Failed:', error.message)
            return null;
        }
    }

    // ─── Super Admin Functions ────────────────────────────────────────

    // Strip password hash + reset state before anything leaves the service
    toSafeUser(u) {
        const { password, resetToken, resetTokenExpiry, resetAttempts, resetTicket, resetTicketExpiry, verifyCode, verifyCodeExpiry, verifyAttempts, codesSent, ...safeUser } = u;
        return safeUser;
    }

    getAllUsers() {
        return this.users.map(u => this.toSafeUser(u));
    }

    updateUserStatus(id, isSuspended) {
        const user = this.getUserById(id);
        if (user) {
            user.isSuspended = isSuspended;
            this.saveUsers();
            return this.toSafeUser(user);
        }
        throw new Error('User not found');
    }

    deleteUser(id) {
        const idx = this.users.findIndex(u => u.id === id);
        if (idx === -1) throw new Error('User not found');
        const [removed] = this.users.splice(idx, 1);
        this.saveUsers();
        return this.toSafeUser(removed);
    }

    updateUserRole(id, role) {
        const user = this.getUserById(id);
        if (user) {
            user.role = role;
            this.saveUsers();
            return this.toSafeUser(user);
        }
        throw new Error('User not found');
    }

    getUserById(id) {
        return this.users.find(u => u.id === id);
    }

    // Resolve a workspace's plan from its owner (the admin/superadmin account
    // that holds the subscription). Team members have plan 'MEMBER', so we must
    // look at the org owner to know the real plan for feature gating.
    getOrgOwner(orgId) {
        if (!orgId) return undefined
        // Prefer the account that actually holds a (non-MEMBER) subscription
        return this.users.find(u => u.orgId === orgId && (u.role === 'admin' || u.role === 'superadmin')
                && String(u.subscription?.plan || 'FREE').toUpperCase() !== 'MEMBER')
            || this.users.find(u => u.orgId === orgId && (u.role === 'admin' || u.role === 'superadmin'))
            || this.users.find(u => u.orgId === orgId && String(u.subscription?.plan || '').toUpperCase() !== 'MEMBER')
    }

    /** The workspace's subscription as it applies now: a running Pro trial counts as Pro (services/plans.js). */
    orgSubscription(orgId) {
        return effectiveSubscription(this.getOrgOwner(orgId)?.subscription)
    }

    getOrgPlan(orgId) {
        const own = this.orgSubscription(orgId).plan
        // self-hosted: an active license gives every workspace its plan (never less than its own)
        const lic = licensedPlan()
        if (!lic) return own
        return own === 'ENTERPRISE' || lic.plan === 'ENTERPRISE' ? 'ENTERPRISE' : lic.plan
    }

    /** Team seats of a workspace: the license's (self-hosted, null = no limit), else the owner's subscription. */
    seatLimit(orgId) {
        const lic = licensedPlan()
        if (lic) return lic.maxMembers
        return this.orgSubscription(orgId).maxMembers
    }

    getUsersByOrgId(orgId) {
        return this.users.filter(u => u.orgId === orgId).map(u => this.toSafeUser(u));
    }

    /** Cluster rules of clusters that were deleted (isGone(clusterId) → true) → how many */
    purgeClusterRules(isGone) {
        let n = 0;
        for (const u of this.users) {
            if (!Array.isArray(u.clusterAccess)) continue;
            const kept = u.clusterAccess.filter(r => !(r.type === 'cluster' && isGone(r.clusterId)));
            n += u.clusterAccess.length - kept.length;
            if (kept.length) u.clusterAccess = kept; else delete u.clusterAccess;
        }
        if (n) this.saveUsers();
        return n;
    }

    /**
     * The Super Admin sets a workspace's plan and limits. What is not edited stays:
     * the trial, payments already counted, the renewal date. An Enterprise deal is
     * recorded in `billing` { amount, cycle, currency, paymentLink, notes, renewsAt }.
     */
    updateUserSubscription(id, plan, maxClusters, maxNodes, maxMembers, billing) {
        const bad = (message, status = 400) => Object.assign(new Error(message), { status });
        const user = this.getUserById(id);
        if (!user) throw bad('User not found', 404);
        const prev = user.subscription || {};
        const before = String(prev.plan || 'FREE').toUpperCase();
        const planU = String(plan || '').toUpperCase();
        if (!['FREE', 'PRO', 'ENTERPRISE'].includes(planU)) throw bad('Plan must be FREE, PRO or ENTERPRISE');
        if (before === 'MEMBER') throw bad(`${user.username} is a team member: the plan belongs to the workspace owner.`);
        // Cashfree decides a running subscription's plan and limits: an edit here would be
        // undone by its next check — and the customer would go on being charged
        if (prev.cashfreeSubscriptionId && ['active', 'past_due'].includes(prev.paymentStatus) && before !== 'FREE') {
            throw bad(`${user.username} pays for ${before} with a renewing Cashfree subscription, which sets the plan and its limits. Cancel it first (the customer under Settings → Plan, or in the Cashfree dashboard), then change the plan here.`, 409);
        }
        const count = (v, what, fallback) => {
            if (v == null || v === '') return fallback;
            const n = Number(v);
            if (!Number.isInteger(n) || n < 1 || n > 1e6) throw bad(`${what}: a whole number from 1 (9999 = unlimited)`);
            return n;
        };
        const preset = PLAN_LIMITS[planU] || { maxClusters: 9999, maxNodes: 9999, maxMembers: 9999 };
        const limits = {
            maxClusters: count(maxClusters, 'Clusters', preset.maxClusters),
            maxNodes: count(maxNodes, 'Nodes', preset.maxNodes),
            maxMembers: count(maxMembers, 'Members', preset.maxMembers),
        };
        // another plan starts afresh; the same plan keeps what came with it
        const sub = planU === before ? { ...prev, plan: planU, ...limits } : { plan: planU, ...limits, ...(prev.paidOrders ? { paidOrders: prev.paidOrders } : {}) };
        const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();
        if (planU === 'ENTERPRISE' && billing) {
            const amount = billing.amount === '' || billing.amount == null ? '' : Number(billing.amount);
            if (amount !== '' && !(amount >= 0 && amount < 1e9)) throw bad('Amount: a number');
            const link = String(billing.paymentLink || '').trim();
            if (link && !/^https:\/\/[^\s]+$/i.test(link)) throw bad('The payment link must start with https://');
            const notes = String(billing.notes || '').slice(0, 2000);
            const renews = billing.renewsAt ? Date.parse(billing.renewsAt) : NaN;
            if (billing.renewsAt && !Number.isFinite(renews)) throw bad('Renewal date: a date');
            if (amount !== '' || link || notes) {
                const cycle = billing.cycle === 'annual' ? 'annual' : 'monthly';
                sub.billing = {
                    amount, cycle, currency: ['USD', 'EUR', 'INR', 'GBP'].includes(billing.currency) ? billing.currency : 'USD',
                    paymentLink: link, notes, provisionedAt: sub.billing?.provisionedAt || new Date().toISOString()
                };
                // the date given; else the one that stands, unless the cycle changed
                const keep = sub.renewsAt && sub.billingCycle === cycle ? sub.renewsAt : null;
                sub.billingCycle = cycle;
                sub.renewsAt = Number.isFinite(renews) ? new Date(renews).toISOString() : keep || inDays(cycle === 'annual' ? 365 : 30);
            } else { delete sub.billing; delete sub.billingCycle; delete sub.renewsAt; }
        } else if (planU === 'PRO' && !sub.renewsAt && !sub.endsAt) {
            sub.billingCycle = 'monthly';
            sub.renewsAt = inDays(30);
        }

        user.subscription = sub;
        this.saveUsers();
        return this.toSafeUser(user);
    }

    /**
     * Send a 6-digit reset code to the account's email. Who asked is never
     * revealed (same answer for unknown accounts). Throws NO_SMTP when this
     * server cannot send email, so the page can say what to do instead.
     */
    async forgotPassword(identifier) {
        if (!mailConfigured()) {
            throw Object.assign(new Error('Password reset by email is not set up on this server. Ask your workspace admin to reset your password (Team & Roles), or the server owner can run: node scripts/reset-password.js <username> <new-password>'), { code: 'NO_SMTP' });
        }
        const user = this.findByLogin(identifier);
        if (!user || !user.email || user.isSuspended) return true;
        // Resend protection: a new code at most once a minute per account
        if (user.resetRequestedAt && Date.now() - user.resetRequestedAt < RESET_RESEND_MS) return true;

        if (!this._mayEmailCode(user)) return true;

        // A cryptographically random 6-digit code. Only its hash is stored; it's
        // bound to this account and burns after MAX_RESET_ATTEMPTS.
        const resetCode = crypto.randomInt(100000, 1000000).toString();
        user.resetToken = hashResetCode(resetCode);
        user.resetTokenExpiry = Date.now() + RESET_CODE_TTL_MS;
        user.resetAttempts = 0;
        user.resetRequestedAt = Date.now();
        this.saveUsers();

        try {
            await sendAccountEmail(user.email, resetCodeEmail(user, resetCode));
        } catch (error) {
            // Undo, so a later attempt is not blocked by the resend limit
            user.resetToken = undefined; user.resetTokenExpiry = undefined; user.resetAttempts = undefined; user.resetRequestedAt = undefined;
            this.saveUsers();
            console.error('[auth] reset email failed:', mailError(error));
            throw Object.assign(new Error('The reset email could not be sent right now. Please try again in a few minutes.'), { code: 'MAIL_FAILED' });
        }
        return true;
    }

    // Check a reset code; wrong guesses count, and after MAX_RESET_ATTEMPTS the
    // code burns (a new one must be requested).
    _checkResetCode(user, code) {
        const invalid = Object.assign(new Error('Wrong or expired code — check the latest email, or send a new code.'), { code: 'BAD_CODE' });
        if (!user || !user.resetToken || !(user.resetTokenExpiry > Date.now())) throw invalid;
        const given = Buffer.from(hashResetCode(String(code ?? '').trim()), 'hex');
        const stored = Buffer.from(user.resetToken, 'hex');
        if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
            user.resetAttempts = (user.resetAttempts || 0) + 1;
            const left = MAX_RESET_ATTEMPTS - user.resetAttempts;
            if (left <= 0) {
                user.resetToken = undefined; user.resetTokenExpiry = undefined; user.resetAttempts = undefined;
                this.saveUsers();
                throw Object.assign(new Error('Too many wrong codes — this code no longer works. Send a new code.'), { code: 'CODE_BURNED' });
            }
            this.saveUsers();
            throw Object.assign(invalid, { attemptsLeft: left });
        }
    }

    /**
     * Step 2 of forgot password: the emailed code is right. It is used up and
     * swapped for a one-time ticket (10 min) that allows setting the password.
     */
    verifyResetCode(identifier, code) {
        const user = this.findByLogin(identifier);
        this._checkResetCode(user, code);
        const ticket = crypto.randomBytes(32).toString('hex');
        user.resetToken = undefined; user.resetTokenExpiry = undefined; user.resetAttempts = undefined;
        user.resetTicket = hashResetCode(ticket);
        user.resetTicketExpiry = Date.now() + RESET_TICKET_TTL_MS;
        this.saveUsers();
        return ticket;
    }

    /** Step 3: new password with the ticket from step 2 (or, older clients, the code itself). */
    async resetPassword(identifier, { ticket, code } = {}, newPassword) {
        const user = this.findByLogin(identifier);
        if (ticket) {
            const ok = user?.resetTicket && user.resetTicketExpiry > Date.now() && (() => {
                const g = Buffer.from(hashResetCode(String(ticket)), 'hex'), st = Buffer.from(user.resetTicket, 'hex');
                return g.length === st.length && crypto.timingSafeEqual(g, st);
            })();
            if (!ok) throw Object.assign(new Error('This reset session expired — start again with Forgot Password.'), { code: 'BAD_TICKET' });
        } else {
            this._checkResetCode(user, code);
        }

        user.resetToken = undefined; user.resetTokenExpiry = undefined; user.resetAttempts = undefined;
        user.resetRequestedAt = undefined; user.resetTicket = undefined; user.resetTicketExpiry = undefined;
        // the code came to that address: the email of a sign-up waiting for confirmation is confirmed too
        if (user.emailVerified === false) Object.assign(user, { emailVerified: true, emailVerifiedAt: new Date().toISOString(), verifyCode: undefined, verifyCodeExpiry: undefined, verifyAttempts: undefined, verifyRequestedAt: undefined });
        await this.setPassword(user, newPassword);   // ends every older session
        this._failures.delete(user.username.toLowerCase());   // the lockout is over too
        // Tell the owner (best effort) — a reset they did not do is a warning sign
        sendAccountEmailLater(user.email, passwordChangedEmail(user), 'password-changed');
        return true;
    }
}

export const authService = new AuthService();
