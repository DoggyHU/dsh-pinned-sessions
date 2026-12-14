// dsh-pinned-sessions —— Client half.
//
// One bundle, one client entry (module id === package name). React and
// ReactDOM come from the page's module table; everything else is plain DOM.
//
// Two kinds of pins, deliberately sourced differently:
//
//   • Sessions — OFFICIAL. `workspaces.list` → `pinnedSessionIds` is the same
//     set the sidebar's own pin action writes, so this bar can never disagree
//     with the sidebar. All actions go through official `uiWorkspace` methods.
//
//   • Workspaces — NOT OFFICIAL. The shell has no workspace pin at all, so this
//     plugin keeps that half in `localStorage`. It only ever stores the pinned
//     Workspace ids and titles; the Sessions shown under one are read from the
//     official snapshot on every render.
//
// Placement: the shell declares no slot above the browsing region, so the bar
// mounts into a host element inserted directly before `sidebar.workspaces`.
window.__ModuleLoader__.load({
  id: 'dsh-pinned-sessions',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const { createPortal } = require('react-dom')
    const { createElement: h, useCallback, useEffect, useMemo, useState } = React

    /** Services this client half needs before it mounts. */
    exports.inject = ['slots', 'contextMenus', 'uiWorkspace', 'sessions', 'workspaces']

    const HOST_CLASS = 'psb-host'
    const STYLE_ID = 'psb-style'
    const EMPTY = []
    /** Sessions shown before the "expand the rest" toggle. */
    const COLLAPSED_ROWS = 8
    /** Only the pinned Workspace list is ours; keyed by version for future moves. */
    const STORE_KEY = 'dsh.pinned-sessions.v1'
    /** Fired on every write so the bar (and any other reader) re-reads the store. */
    const STORE_EVENT = 'pinned-sessions:change'

    /* -------------------------------------------------------------- store --- */

    function readWorkspaces() {
      try {
        const raw = window.localStorage.getItem(STORE_KEY)
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        const list = parsed === null || parsed === undefined ? undefined : parsed.workspaces
        if (!Array.isArray(list)) return []
        return list.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.id === 'string' && entry.id.length > 0)
      } catch {
        return []
      }
    }

    function writeWorkspaces(list) {
      try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ workspaces: list })) } catch { /* quota */ }
    }

    /** Write, then tell every reader — the menu and the bar mutate the same list. */
    function commitWorkspaces(list) {
      writeWorkspaces(list)
      try { window.dispatchEvent(new Event(STORE_EVENT)) } catch { /* no window */ }
    }

    /** Pin or unpin one Workspace by id, keeping the list order stable. */
    function toggleWorkspace(id, title) {
      const list = readWorkspaces()
      const exists = list.some((entry) => entry.id === id)
      commitWorkspaces(exists
        ? list.filter((entry) => entry.id !== id)
        : [...list, { id, title: typeof title === 'string' ? title : '' }])
    }

    /* ------------------------------------------------------------- region --- */

    /** The sidebar's browsing region, or a usable stand-in for it. */
    function findRegion() {
      const bySlot = document.querySelector('[data-slot="sidebar.workspaces"]')
      if (bySlot !== null && bySlot.parentElement !== null) return bySlot
      const header = document.querySelector('[class*="sectionHeader"]')
      if (header !== null && header.parentElement !== null && header.parentElement.parentElement !== null) {
        return header.parentElement
      }
      return null
    }

    /** Keep exactly one host element directly above the browsing region. */
    function ensureHost() {
      const region = findRegion()
      if (region === null || region.parentElement === null) return null
      const parent = region.parentElement
      const existing = parent.querySelector(':scope > .' + HOST_CLASS)
      if (existing !== null) return existing
      const host = document.createElement('div')
      host.className = HOST_CLASS
      parent.insertBefore(host, region)
      return host
    }

    /** Create (and keep attached) the portal container. */
    function useHost() {
      const [host, setHost] = useState(null)
      useEffect(() => {
        let current = null
        const attach = () => {
          const next = ensureHost()
          if (next !== current) { current = next; setHost(next) }
        }
        attach()
        const observer = new MutationObserver(() => { attach() })
        observer.observe(document.body, { childList: true, subtree: true })
        return () => {
          observer.disconnect()
          if (current !== null && current.isConnected) current.remove()
        }
      }, [])
      return host
    }

    /* -------------------------------------------------------------- data --- */

    /** A Session row's display title, from the official list snapshot. */
    function titleOf(byId, id) {
      const row = byId === undefined || byId === null ? undefined : byId[id]
      const title = row === undefined || row === null ? undefined : (row.title ?? row.displayTitle ?? row.name)
      return typeof title === 'string' && title.length > 0 ? title : id
    }

    /** Official group membership: which Workspace claims this Session. */
    function workspaceOf(items, id) {
      if (!Array.isArray(items)) return undefined
      for (const item of items) {
        const ids = item === null || item === undefined ? undefined : item.sessionIds
        if (!Array.isArray(ids) || !ids.includes(id)) continue
        const workspaceId = item.workspaceId ?? item.id
        if (typeof workspaceId === 'string' && workspaceId.length > 0) return workspaceId
      }
      return undefined
    }

    /** One Workspace's identity, title, and Session ids from the snapshot. */
    function workspaceInfo(items, id) {
      if (!Array.isArray(items)) return undefined
      const item = items.find((entry) => entry !== null && entry !== undefined && (entry.workspaceId ?? entry.id) === id)
      if (item === undefined) return undefined
      const title = item.title ?? item.name
      return {
        id,
        title: typeof title === 'string' && title.length > 0 ? title : id,
        sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds : EMPTY,
      }
    }

    /** One status word for the dot: pending wins over running, running over unread. */
    function stateOf(statuses, id) {
      const row = statuses === undefined || statuses === null ? undefined : statuses[id]
      if (row === undefined || row === null) return 'idle'
      if (row.pendingInteraction) return 'warning'
      if (row.running) return 'ongoing'
      if (row.completionUnread) return 'done'
      return 'idle'
    }

    /* --------------------------------------------------------------- view --- */

    const DOT_TITLE = { warning: '等待你处理', ongoing: '运行中', done: '跑完未看', idle: '空闲' }

    function Action({ kind, label, glyph, onClick }) {
      return h('button', {
        type: 'button',
        className: 'psb-action',
        title: label,
        'aria-label': label,
        'data-action': kind,
        onClick: (event) => { event.stopPropagation(); onClick() },
      }, h('span', { 'aria-hidden': 'true' }, glyph))
    }

    /** One pinned Session row. */
    function SessionRow({ id, title, state, workspaceId, uiWorkspace }) {
      const open = useCallback(() => {
        try { uiWorkspace?.openSession?.(id) } catch { /* the shell refused */ }
      }, [id, uiWorkspace])

      return h('div', {
        className: 'psb-row',
        role: 'button',
        tabIndex: 0,
        title,
        'data-session-id': id,
        onClick: open,
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open() } },
      },
      h('span', { className: 'psb-dot', 'data-state': state, title: DOT_TITLE[state] ?? '' }),
      h('span', { className: 'psb-title' }, title),
      h('span', { className: 'psb-actions' },
        h(Action, { kind: 'unpin', label: '取消置顶', glyph: '✕', onClick: () => uiWorkspace?.unpinSession?.(id) }),
        h(Action, { kind: 'archive', label: '归档', glyph: '▣', onClick: () => uiWorkspace?.archiveSession?.(id) }),
        workspaceId !== undefined && h(Action, {
          kind: 'new-session',
          label: '在同一工作区新建会话',
          glyph: '＋',
          onClick: () => uiWorkspace?.startSession?.(workspaceId),
        }),
      ))
    }

    /** One pinned Workspace row, expanding into its own Sessions. */
    function WorkspaceRow({ id, title, sessions, expanded, onToggle, onOpen, onUnpin, uiWorkspace }) {
      return h('div', { className: 'psb-group' },
        h('div', {
          className: 'psb-row psb-wsRow',
          role: 'button',
          tabIndex: 0,
          title,
          'data-workspace-id': id,
          onClick: onOpen,
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() } },
        },
        h('button', {
          type: 'button',
          className: 'psb-chevronBtn',
          'aria-label': expanded ? '折叠' : '展开',
          'aria-expanded': expanded,
          onClick: (event) => { event.stopPropagation(); onToggle() },
        }, h('span', { className: 'psb-chevron', 'data-collapsed': expanded ? '0' : '1', 'aria-hidden': 'true' }, '▾')),
        h('span', { className: 'psb-folder', 'aria-hidden': 'true' }, '▣'),
        h('span', { className: 'psb-title' }, title),
        h('span', { className: 'psb-count' }, String(sessions.length)),
        h('span', { className: 'psb-actions' },
          h(Action, { kind: 'unpin-workspace', label: '取消置顶工作区', glyph: '✕', onClick: onUnpin }),
          h(Action, { kind: 'new-session', label: '在此工作区新建会话', glyph: '＋', onClick: () => uiWorkspace?.startSession?.(id) }),
        )),
        expanded && sessions.map((row) => h(SessionRow, {
          key: row.id,
          id: row.id,
          title: row.title,
          state: row.state,
          workspaceId: id,
          uiWorkspace,
        })))
    }

    /** The bar itself. */
    function Bar(props) {
      const { useSessions, useWorkspaces, useSessionStatus, uiWorkspace } = props
      const [expanded, setExpanded] = useState(false)
      const [collapsed, setCollapsed] = useState(false)
      const [picking, setPicking] = useState(false)
      const [pinnedWorkspaces, setPinnedWorkspaces] = useState(readWorkspaces)
      const [expandedWorkspaces, setExpandedWorkspaces] = useState({})

      // The workspace row menu writes the same store; re-read on its signal so
      // pinning from the official menu updates this bar without a reload.
      useEffect(() => {
        const reread = () => setPinnedWorkspaces(readWorkspaces())
        window.addEventListener(STORE_EVENT, reread)
        return () => window.removeEventListener(STORE_EVENT, reread)
      }, [])

      const pinnedIds = useWorkspaces((snapshot) => {
        const ids = snapshot === undefined || snapshot === null ? undefined : snapshot.pinnedSessionIds
        return Array.isArray(ids) ? ids : EMPTY
      })
      const items = useWorkspaces((snapshot) => (snapshot === undefined || snapshot === null ? undefined : snapshot.items))
      const byId = useSessions((state) => (state === undefined || state === null ? undefined : state.byId))
      const statuses = useSessionStatus((state) => state)

      const commit = useCallback((next) => {
        setPinnedWorkspaces(next)
        commitWorkspaces(next)
      }, [])

      const groups = useMemo(() => pinnedWorkspaces.map((entry) => {
        const info = workspaceInfo(items, entry.id)
        const title = info?.title ?? (typeof entry.title === 'string' && entry.title.length > 0 ? entry.title : entry.id)
        const sessions = (info?.sessionIds ?? EMPTY).map((id) => ({
          id,
          title: titleOf(byId, id),
          state: stateOf(statuses, id),
        }))
        return { id: entry.id, title, sessions }
      }), [pinnedWorkspaces, items, byId, statuses])

      const sessionRows = useMemo(() => pinnedIds.map((id) => ({
        id,
        title: titleOf(byId, id),
        state: stateOf(statuses, id),
        workspaceId: workspaceOf(items, id),
      })), [pinnedIds, byId, statuses, items])

      /** Workspaces the operator can still pin: official ones not already pinned. */
      const candidates = useMemo(() => {
        if (!Array.isArray(items)) return EMPTY
        const taken = new Set(pinnedWorkspaces.map((entry) => entry.id))
        return items
          .map((item) => ({ id: item.workspaceId ?? item.id, title: item.title ?? item.name ?? '' }))
          .filter((item) => typeof item.id === 'string' && item.id.length > 0 && !taken.has(item.id))
      }, [items, pinnedWorkspaces])

      const total = groups.length + sessionRows.length
      if (total === 0 && !picking) return null

      const shownSessions = collapsed ? EMPTY : (expanded ? sessionRows : sessionRows.slice(0, COLLAPSED_ROWS))
      const rest = sessionRows.length - shownSessions.length

      return h('div', { className: 'psb-section', 'data-picking': picking ? '1' : '0' },
        h('div', { className: 'psb-headerRow' },
          h('button', {
            type: 'button',
            className: 'psb-header',
            onClick: () => setCollapsed(!collapsed),
            'aria-expanded': !collapsed,
          },
          h('span', { className: 'psb-chevron', 'data-collapsed': collapsed ? '1' : '0', 'aria-hidden': 'true' }, '▾'),
          h('span', { className: 'psb-heading' }, '置顶'),
          h('span', { className: 'psb-count' }, String(total))),
          h(Action, {
            kind: 'pick-workspace',
            label: picking ? '收起工作区选择' : '置顶一个工作区',
            glyph: '＋',
            onClick: () => setPicking(!picking),
          })),

        picking && h('div', { className: 'psb-picker' },
          candidates.length === 0
            ? h('div', { className: 'psb-empty' }, '没有可置顶的工作区')
            : candidates.map((item) => h('button', {
              key: item.id,
              type: 'button',
              className: 'psb-pickerItem',
              onClick: () => {
                commit([...pinnedWorkspaces, { id: item.id, title: item.title }])
                setPicking(false)
              },
            }, h('span', { className: 'psb-folder', 'aria-hidden': 'true' }, '▣'),
            h('span', { className: 'psb-title' }, item.title.length > 0 ? item.title : item.id)))),

        !collapsed && groups.map((group) => h(WorkspaceRow, {
          key: group.id,
          id: group.id,
          title: group.title,
          sessions: group.sessions,
          expanded: expandedWorkspaces[group.id] === true,
          onToggle: () => setExpandedWorkspaces({ ...expandedWorkspaces, [group.id]: expandedWorkspaces[group.id] !== true }),
          onOpen: () => { try { void uiWorkspace?.openWorkspace?.(group.id) } catch { /* the shell refused */ } },
          onUnpin: () => commit(pinnedWorkspaces.filter((entry) => entry.id !== group.id)),
          uiWorkspace,
        })),

        shownSessions.map((row) => h(SessionRow, {
          key: row.id,
          id: row.id,
          title: row.title,
          state: row.state,
          workspaceId: row.workspaceId,
          uiWorkspace,
        })),

        rest > 0 && h('button', { type: 'button', className: 'psb-more', onClick: () => setExpanded(true) }, '展开其余 ' + rest + ' 个'),
        expanded && sessionRows.length > COLLAPSED_ROWS && h('button', { type: 'button', className: 'psb-more', onClick: () => setExpanded(false) }, '收起'))
    }

    /** Portal the bar into the host element above the browsing region. */
    function BarMount(props) {
      const host = useHost()
      if (host === null) return null
      return createPortal(h(Bar, props), host)
    }

    /* -------------------------------------------------------------- style --- */

    const CSS = `
.psb-section { display: flex; flex-direction: column; padding: 2px 6px 6px; }
.psb-headerRow { display: flex; align-items: center; gap: 2px; }
.psb-header { display: flex; align-items: center; gap: 6px; flex: 1 1 auto; height: 28px; padding: 0 6px;
  background: none; border: 0; border-radius: 6px; color: var(--dsw-alias-text-3, #8a8f98);
  font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.psb-header:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12)); }
.psb-chevron { display: inline-block; width: 10px; transition: transform 120ms ease; }
.psb-chevron[data-collapsed="1"] { transform: rotate(-90deg); }
.psb-heading { flex: 1 1 auto; }
.psb-count { flex: 0 0 auto; opacity: .7; font-size: 12px; color: var(--dsw-alias-text-3, #8a8f98); }
.psb-row { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px; border-radius: 6px;
  color: var(--dsw-alias-text-1, inherit); font-size: 13px; cursor: pointer; }
.psb-row:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.14)); }
.psb-row:focus-visible { outline: 2px solid var(--dsw-accent, #4f8cff); outline-offset: -2px; }
.psb-wsRow { color: var(--dsw-alias-text-1, inherit); }
.psb-chevronBtn { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 20px;
  padding: 0; background: none; border: 0; color: var(--dsw-alias-text-3, #8a8f98); cursor: pointer; }
.psb-folder { flex: 0 0 auto; opacity: .8; font-size: 12px; }
.psb-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-text-3, #9aa0a6); }
.psb-dot[data-state="ongoing"] { background: var(--dsw-alias-accent, #4f8cff); }
.psb-dot[data-state="done"] { background: var(--dsw-alias-success, #35c46a); }
.psb-dot[data-state="warning"] { background: var(--dsw-alias-warning, #e0a800); }
.psb-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.psb-actions { display: none; flex: 0 0 auto; align-items: center; gap: 2px; }
.psb-row:hover .psb-actions, .psb-row:focus-within .psb-actions { display: inline-flex; }
.psb-headerRow .psb-action { display: inline-flex; }
.psb-action { width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center;
  padding: 0; background: none; border: 0; border-radius: 4px; color: var(--dsw-alias-text-3, #8a8f98);
  font-size: 11px; line-height: 1; cursor: pointer; }
.psb-action:hover { background: var(--dsw-alias-bg-layer-3, rgba(127,127,127,.22)); color: var(--dsw-alias-text-1, inherit); }
.psb-picker { display: flex; flex-direction: column; gap: 1px; max-height: 240px; overflow: auto;
  margin: 2px 0 4px; padding: 2px; border-radius: 8px; background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08)); }
.psb-pickerItem { display: flex; align-items: center; gap: 6px; width: 100%; height: 26px; padding: 0 6px;
  background: none; border: 0; border-radius: 6px; color: var(--dsw-alias-text-1, inherit);
  font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.psb-pickerItem:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16)); }
.psb-empty { padding: 6px; font-size: 12px; color: var(--dsw-alias-text-3, #8a8f98); }
.psb-more { width: 100%; height: 24px; padding: 0 6px; background: none; border: 0; border-radius: 6px;
  color: var(--dsw-alias-text-3, #8a8f98); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.psb-more:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12)); }
`

    function injectStyles() {
      if (document.getElementById(STYLE_ID) !== null) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.dataset.plugin = 'dsh-pinned-sessions'
      style.textContent = CSS
      document.head.append(style)
    }

    /* -------------------------------------------------------------- apply --- */

    exports.apply = function apply(ctx) {
      const uiWorkspace = ctx.get('uiWorkspace')

      ctx.effect(() => {
        injectStyles()
        return () => { document.getElementById(STYLE_ID)?.remove() }
      }, 'pinned-sessions: styles')

      // The entry point the operator asked for: a real row in the official
      // workspace "..." menu, registered through the official context-menu
      // service (no DOM guessing, no localized-label matching). Official icons
      // `workspace.pin` / `workspace.unpin` already exist, so the row matches
      // the shipped session pin action visually.
      ctx.effect(() => ctx.contextMenus.register({
        id: 'pinned-sessions.workspace-pin',
        target: 'workspace',
        order: 90,
        resolve: (value) => {
          const workspaceId = value === null || value === undefined ? undefined : value.workspaceId
          if (typeof workspaceId !== 'string' || workspaceId.length === 0) return []
          const pinned = readWorkspaces().some((entry) => entry.id === workspaceId)
          return [{
            id: pinned ? 'pinned-sessions.unpin-workspace' : 'pinned-sessions.pin-workspace',
            label: pinned ? '取消置顶工作区' : '置顶工作区',
            icon: { key: pinned ? 'workspace.unpin' : 'workspace.pin' },
            run: () => { toggleWorkspace(workspaceId, value.displayTitle) },
          }]
        },
      }), 'pinned-sessions: workspace menu entry')

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'pinned-sessions.bar',
        order: 5,
        // Slot registration takes the inject face as a factory, not an object.
        inject: () => ({ uiWorkspace }),
      }, BarMount)), 'pinned-sessions: bar')
    }

    return module.exports
  },
})
