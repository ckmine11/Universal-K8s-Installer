/**
 * The session token in a JSON answer only when a script asks for it ({ "returnToken": true }).
 * The browser has it in an httpOnly cookie that page scripts cannot read; in the body it was
 * readable by any script on the page (one XSS away from a 24-hour session).
 */
export function sessionTokenBody(req, token) {
    return req?.body?.returnToken === true ? { token } : {}
}
