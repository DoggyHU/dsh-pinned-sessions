/**
 * Host half of dsh-pinned-sessions.
 *
 * Every fact this plugin shows is already official: the workspace snapshot's
 * `pinnedSessionIds`, the session list, and the unified session status. Nothing
 * to store, nothing to route — the Host row exists only so the bundle has a row
 * to mount and the Client half gets discovered.
 *
 * @module dsh-pinned-sessions
 */

/** Cordis plugin name. */
export const name = 'dsh-pinned-sessions'

/** No Host services are required. */
export const inject = []

/** Mount the (empty) Host half. */
export function apply() {}
