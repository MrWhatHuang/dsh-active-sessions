/**
 * Active sessions area above the sidebar Workspace list.
 *
 * The shipped `sidebar.workspaces` occupant owns the whole browsing region and
 * its child-slot seats, so this plugin wraps that occupant at the registry
 * entry instead of shadowing a single slot (shadowing would replace the
 * Workspace browser). The wrapped render keeps every shipped prop and adds the
 * section in front of it, sharing the same standard hooks and stores.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-active-sessions',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useState, useSyncExternalStore } = React

    const NS = 'dshActiveSessions'
    const STORAGE_KEY = 'dsh.active-sessions.v1'
    const DEFAULT_RECENT_ACTIVE_MINUTES = 10

    const DICT = {
      zh: {
        section: '活跃会话',
        'section.empty': '暂无活跃会话',
        'section.dropped': '已从活跃区移除',
        'section.undo': '撤销',
        'status.running': '运行中',
        'status.pending': '待处理',
        'status.unread': '待查看',
        'status.failed': '待查看 · 失败',
        'status.recent': '近期活跃',
        'status.always': '始终活跃',
        'action.locate': '定位到工作区',
        'action.drop': '失去活跃',
        'action.always': '始终活跃',
        'action.alwaysCancel': '取消始终活跃',
        'hint.locate': '展开并滚动到该会话所在的工作区',
        'hint.drop': '从活跃区移除；下次有新活动会回来',
        'hint.always': '始终留在活跃区；再次点击取消',
        'settings.nav': '活跃会话区',
        'settings.title': '活跃会话区',
        'settings.description': '「活跃会话」显示正在运行、等待你处理、刚完成待查看的会话，以及最近有活动的会话。',
        'settings.window': '活跃时间窗',
        'settings.windowHint': '最近这么多分钟内有过活动的会话也算活跃。设为 0 则只看运行、待处理和待查看的会话。',
        'settings.unit': '分钟',
        'settings.reset': '重置「失去活跃」与「始终活跃」标记',
        'section.collapse': '折叠活跃会话',
        'section.expand': '展开活跃会话',
      },
      en: {
        section: 'Active sessions',
        'section.empty': 'No active sessions',
        'section.dropped': 'Removed from active sessions',
        'section.undo': 'Undo',
        'status.running': 'Running',
        'status.pending': 'Awaiting you',
        'status.unread': 'Needs review',
        'status.failed': 'Needs review · failed',
        'status.recent': 'Recent activity',
        'status.always': 'Always active',
        'action.locate': 'Locate workspace',
        'action.drop': 'Drop active',
        'action.always': 'Always active',
        'action.alwaysCancel': 'Stop always active',
        'hint.locate': 'Expand and scroll to this Session’s Workspace',
        'hint.drop': 'Remove from this area; returns on the next activity',
        'hint.always': 'Keep in this area; click again to stop',
        'settings.nav': 'Active sessions',
        'settings.title': 'Active sessions',
        'settings.description': 'Active sessions lists Sessions that are running, awaiting you, or have a completion to review, as well as Sessions with recent activity.',
        'settings.window': 'Activity window',
        'settings.windowHint': 'A Session active within this many minutes also counts as active. Set 0 to count only running, awaiting, and review Sessions.',
        'settings.unit': 'minutes',
        'settings.reset': 'Reset Drop active and Always active marks',
        'section.collapse': 'Collapse active sessions',
        'section.expand': 'Expand active sessions',
      },
    }

    function emptyPersisted() {
      return { alwaysActive: [], dismissed: {}, recentActiveMinutes: DEFAULT_RECENT_ACTIVE_MINUTES, collapsed: false }
    }

    function normalizeMinutes(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return DEFAULT_RECENT_ACTIVE_MINUTES
      return Math.min(1440, Math.max(0, Math.floor(number)))
    }

    function readPersisted() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (raw === null) return emptyPersisted()
        const parsed = JSON.parse(raw)
        const alwaysActive = Array.isArray(parsed && parsed.alwaysActive)
          ? [...new Set(parsed.alwaysActive.filter(id => typeof id === 'string'))]
          : []
        const dismissed = {}
        if (parsed && parsed.dismissed && typeof parsed.dismissed === 'object') {
          for (const [id, stamp] of Object.entries(parsed.dismissed)) {
            if (typeof stamp === 'string') dismissed[id] = stamp
          }
        }
        const recentActiveMinutes = parsed && parsed.recentActiveMinutes !== undefined
          ? normalizeMinutes(parsed.recentActiveMinutes)
          : DEFAULT_RECENT_ACTIVE_MINUTES
        return { alwaysActive, dismissed, recentActiveMinutes, collapsed: parsed && parsed.collapsed === true }
      } catch (error) {
        console.warn('[dsh-active-sessions] could not read saved state:', error)
        return emptyPersisted()
      }
    }

    let persisted = readPersisted()
    const persistedListeners = new Set()

    function subscribePersisted(listener) {
      persistedListeners.add(listener)
      return () => { persistedListeners.delete(listener) }
    }

    function getPersisted() {
      return persisted
    }

    function commitPersisted(next) {
      persisted = next
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch (error) {
        console.warn('[dsh-active-sessions] could not save state:', error)
      }
      for (const listener of [...persistedListeners]) listener()
    }

    /** A stamp describes one activity episode; a dismissal only hides the episode it was given for. */
    function stampOf(summary, status) {
      return JSON.stringify([
        summary && summary.updatedAt !== undefined ? summary.updatedAt : 0,
        status === undefined ? null : status.running === true,
        status === undefined || status.pendingInteraction === undefined
          ? null
          : String(status.pendingInteraction && status.pendingInteraction.kind !== undefined
            ? status.pendingInteraction.kind
            : 'pending'),
        status === undefined ? null : status.completionUnread === true,
        status === undefined ? null : status.completionFailed === true,
      ])
    }

    /** The live activity kind of a Session, or undefined when it is not active now. */
    function activityKind(status) {
      if (status === undefined) return undefined
      if (status.pendingInteraction !== undefined) return 'pending'
      if (status.running === true) return 'running'
      if (status.completionUnread === true) return status.completionFailed === true ? 'failed' : 'unread'
      return undefined
    }

    const KIND_RANK = { pending: 0, running: 1, failed: 2, unread: 2, recent: 3, always: 4 }

    function collectRows(sessions, statusMap, workspaces, saved, now) {
      const archived = new Set(workspaces && workspaces.archivedSessionIds ? workspaces.archivedSessionIds : [])
      const always = new Set(saved.alwaysActive)
      const recentWindow = normalizeMinutes(saved.recentActiveMinutes) * 60000
      const rows = []
      for (const id of sessions.ids || []) {
        const summary = sessions.byId ? sessions.byId[id] : undefined
        if (summary === undefined) continue
        if (summary.blank === true) continue
        if (summary.origin === 'subagent' || summary.origin === 'side') continue
        if (archived.has(id)) continue
        const status = statusMap ? statusMap.get(id) : undefined
        const kind = activityKind(status)
        const pinned = always.has(id)
        const recent = recentWindow > 0
          && typeof summary.updatedAt === 'number'
          && summary.updatedAt > 0
          && now - summary.updatedAt <= recentWindow
        if (!pinned && kind === undefined && !recent) continue
        if (!pinned && saved.dismissed[id] === stampOf(summary, status)) continue
        rows.push({
          id,
          summary,
          kind: kind === undefined ? (recent ? 'recent' : 'always') : kind,
          pinned,
        })
      }
      rows.sort((a, b) =>
        (KIND_RANK[a.kind] - KIND_RANK[b.kind])
        || ((b.summary.updatedAt || 0) - (a.summary.updatedAt || 0))
        || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      return rows
    }

    const CSS = `
.dsh-active-sessions{flex:none;box-sizing:border-box;min-width:0;padding:0 0 4px}
.dsh-active-sessions__header{display:flex;align-items:center;height:36px;flex:none;box-sizing:border-box;padding-inline-start:var(--dsh-sidebar-row-padding,8px);padding-inline-end:8px;color:var(--dsw-alias-label-tertiary)}
.dsh-active-sessions__toggle{display:flex;align-items:center;gap:6px;width:100%;height:32px;border:none;border-radius:var(--dsw-radius-md,8px);padding:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dsh-active-sessions__toggle:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}
.dsh-active-sessions__chevron{display:inline-flex;flex:none;color:var(--dsw-alias-label-caption)}
.dsh-active-sessions__chevron>svg{display:block;width:12px;height:12px;transition:transform 150ms var(--ds-ease-in-out)}
.dsh-active-sessions__chevron[data-collapsed="false"]>svg{transform:rotate(90deg)}
.dsh-active-sessions__title{font-size:14px;font-weight:400;line-height:20px;white-space:nowrap}
.dsh-active-sessions__count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}
.dsh-active-sessions__list{list-style:none;margin:0;padding:0;max-height:224px;overflow-y:auto}
.dsh-active-sessions__item{margin:0;padding:0}
.dsh-active-sessions__empty{margin:0;padding:0 8px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-active-sessions__notice{display:flex;align-items:center;gap:8px;margin:4px 0 0;padding:0 8px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-active-sessions__undo{border:none;background:transparent;padding:0;color:var(--dsw-alias-brand-primary);font:inherit;cursor:pointer;text-decoration:underline}
.dsh-active-sessions__undo:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}
.dsh-active-sessions__row{display:flex;align-items:center;height:32px;box-sizing:border-box;border-radius:var(--dsw-radius-md,8px);border-inline:var(--dsh-sidebar-paint-inset,0px) solid transparent;background-clip:padding-box;padding:0 8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,8px) - var(--dsh-sidebar-paint-inset,0px));cursor:pointer}
@media (hover:hover){.dsh-active-sessions__row:hover{background-color:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent))}}
.dsh-active-sessions__row[data-current="true"]{background-color:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent))}
.dsh-active-sessions__dot{position:relative;flex:none;display:inline-block;width:10px;height:10px;margin-inline-end:var(--dsh-sidebar-label-gap,6px);color:var(--dsw-alias-state-idle-primary)}
.dsh-active-sessions__dot::before{content:"";position:absolute;inset:20%;border-radius:50%;background:currentColor}
.dsh-active-sessions__dot[data-kind="running"]{color:var(--dsw-alias-label-tertiary)}
.dsh-active-sessions__dot[data-kind="running"]::before{inset:auto;left:-2px;top:-2px;width:14px;height:14px;box-sizing:border-box;background:transparent;border:1.5px solid currentColor;border-right-color:transparent;animation:dsh-active-sessions-spin 1s linear infinite}
.dsh-active-sessions__dot[data-kind="pending"]{color:var(--dsw-alias-state-warn-primary)}
.dsh-active-sessions__dot[data-kind="unread"]{color:var(--dsw-alias-state-success-primary)}
.dsh-active-sessions__dot[data-kind="failed"]{color:var(--dsw-alias-state-error-primary)}
.dsh-active-sessions__dot[data-kind="recent"]{color:var(--dsw-alias-label-tertiary)}
.dsh-active-sessions__dot[data-kind="always"]{color:var(--dsw-alias-brand-primary)}
.dsh-active-sessions__titleButton{flex:1;min-width:0;display:block;border:none;padding:0;background:none;text-align:left;font:inherit;font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-active-sessions__titleButton:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px;border-radius:2px}
.dsh-active-sessions__row[data-always="true"] .dsh-active-sessions__titleButton{font-weight:500}
.dsh-active-sessions__meta{flex:none;max-width:150px;margin-inline-start:auto;padding-inline-start:8px;font-size:10px;line-height:16px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-active-sessions__pinmark{flex:none;display:inline-flex;align-items:center;margin-inline-start:-4px;color:var(--dsw-alias-brand-primary)}
.dsh-active-sessions__pinmark>svg{display:block;width:12px;height:12px}
.dsh-active-sessions__actions{display:none;flex:none;align-items:center;gap:2px;margin-inline-start:4px}
.dsh-active-sessions__row:hover .dsh-active-sessions__actions,.dsh-active-sessions__row:focus-within .dsh-active-sessions__actions{display:inline-flex}
.dsh-active-sessions__row:hover .dsh-active-sessions__meta,.dsh-active-sessions__row:focus-within .dsh-active-sessions__meta{display:none}
@media (hover:none){.dsh-active-sessions__actions{display:inline-flex}.dsh-active-sessions__meta{display:none}}
.dsh-active-sessions__action{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:none;border-radius:var(--dsw-radius-xs,4px);padding:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.dsh-active-sessions__action>svg{display:block;width:14px;height:14px}
@media (hover:hover){.dsh-active-sessions__action:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent));color:var(--dsw-alias-label-primary)}}
.dsh-active-sessions__action:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}
.dsh-active-sessions__action[data-pressed="true"]{color:var(--dsw-alias-brand-primary);font-weight:500}
.dsh-active-settings{max-width:640px;padding:8px 0;color:var(--dsw-alias-label-primary)}
.dsh-active-settings__title{margin:0 0 8px;font-size:20px;line-height:28px;font-weight:600}
.dsh-active-settings__description{margin:0 0 24px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dsh-active-settings__row{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding:16px 0;border-top:.5px solid var(--dsw-alias-border-l1)}
.dsh-active-settings__label{font-size:14px;line-height:22px}
.dsh-active-settings__hint{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-active-settings__control{display:flex;align-items:center;gap:6px;flex:none;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-active-settings__input{box-sizing:border-box;width:72px;height:32px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,4px);padding:0 8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:right}
.dsh-active-settings__input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}
.dsh-active-settings__reset{margin-top:8px;border:none;border-radius:var(--dsw-radius-sm,4px);padding:4px 8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
@media (hover:hover){.dsh-active-settings__reset:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent));color:var(--dsw-alias-label-primary)}}
.dsh-active-settings__reset:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}
[data-dsh-active-sessions-located]{animation:dsh-active-sessions-flash 1.6s ease-out}
@keyframes dsh-active-sessions-spin{to{transform:rotate(360deg)}}
@keyframes dsh-active-sessions-flash{0%{box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary)}100%{box-shadow:inset 0 0 0 2px transparent}}
@media (prefers-reduced-motion:reduce){.dsh-active-sessions__dot[data-kind="running"]::before{animation:none}[data-dsh-active-sessions-located]{animation:none}}
`

    function rowKeyOf(workspaces, sessionId) {
      const item = workspaces && workspaces.items
        ? workspaces.items.find(workspace => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId))
        : undefined
      return item === undefined ? '' : String(item.workspaceId)
    }

    function findRowByKey(value) {
      const nodes = document.querySelectorAll('[data-row-key]')
      for (const node of nodes) {
        if (node.getAttribute('data-row-key') === value) return node
      }
      return null
    }

    const ICON_PROPS = {
      viewBox: '0 0 24 24', width: 14, height: 14, fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
    }

    function LocateIcon() {
      return h('svg', ICON_PROPS,
        h('circle', { cx: 12, cy: 12, r: 7 }),
        h('path', { d: 'M12 2v4M12 18v4M2 12h4M18 12h4' }))
    }

    function DropIcon() {
      return h('svg', ICON_PROPS,
        h('circle', { cx: 12, cy: 12, r: 8 }),
        h('path', { d: 'M8 12h8' }))
    }

    function AlwaysIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z', stroke: 'currentColor', strokeWidth: 1.1, strokeLinejoin: 'round' }),
        h('path', { d: 'M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z', fill: 'currentColor' }))
    }

    function ChevronIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M5.5 4.5C5.5 4.40714 5.52586 4.31612 5.57467 4.23713C5.62349 4.15815 5.69334 4.09431 5.77639 4.05279C5.85945 4.01126 5.95242 3.99368 6.0449 4.00202C6.13738 4.01036 6.22572 4.04429 6.3 4.1L10.967 7.6C11.0291 7.64657 11.0795 7.70697 11.1142 7.77639C11.1489 7.84582 11.167 7.92238 11.167 8C11.167 8.07762 11.1489 8.15418 11.1142 8.22361C11.0795 8.29303 11.0291 8.35343 10.967 8.4L6.3 11.9C6.22572 11.9557 6.13738 11.9896 6.0449 11.998C5.95242 12.0063 5.85945 11.9887 5.77639 11.9472C5.69334 11.9057 5.62349 11.8419 5.57467 11.7629C5.52586 11.6839 5.5 11.5929 5.5 11.5V4.5Z', fill: 'currentColor' }))
    }

    function apply(ctx) {
      const tr = ctx.locale.bind(NS)

      ctx.effect(() => ctx.locale.register(NS, DICT), 'dsh-active-sessions: dictionaries')

      function locateWorkspace(sessionId, workspaces, actions, fallbackOpen) {
        const key = rowKeyOf(workspaces, sessionId)
        try {
          if (actions && typeof actions.setGroupBy === 'function') actions.setGroupBy('workspace')
          if (actions && typeof actions.setArchivedFilter === 'function') actions.setArchivedFilter('default')
          if (actions && typeof actions.setGroupExpanded === 'function') actions.setGroupExpanded(key, true)
        } catch (error) {
          console.warn('[dsh-active-sessions] could not reveal workspace:', error)
        }
        let tries = 0
        const tick = () => {
          const row = findRowByKey('workspace:' + key)
          if (row !== null) {
            if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center', behavior: 'smooth' })
            row.setAttribute('data-dsh-active-sessions-located', 'true')
            window.setTimeout(() => { row.removeAttribute('data-dsh-active-sessions-located') }, 1600)
            return
          }
          if (tries++ < 40) window.setTimeout(tick, 50)
          else fallbackOpen(sessionId)
        }
        window.setTimeout(tick, 0)
      }

      function ActiveSessionsArea(props) {
        const sessions = props.useSessions(snapshot => snapshot)
        const statusMap = props.useSessionStatus(snapshot => snapshot)
        const workspaces = props.useWorkspaces(snapshot => snapshot)
        const saved = useSyncExternalStore(subscribePersisted, getPersisted, getPersisted)
        const [undoState, setUndoState] = useState(null)
        const [now, setNow] = useState(() => Date.now())
        useEffect(() => {
          const timer = window.setInterval(() => setNow(Date.now()), 30000)
          return () => { window.clearInterval(timer) }
        }, [])
        const rows = useMemo(
          () => collectRows(sessions, statusMap, workspaces, saved, now),
          [sessions, statusMap, workspaces, saved, now],
        )

        useEffect(() => {
          const dismissed = saved.dismissed || {}
          const next = {}
          let changed = false
          for (const [id, stamp] of Object.entries(dismissed)) {
            const summary = sessions.byId ? sessions.byId[id] : undefined
            if (summary !== undefined && stampOf(summary, statusMap.get(id)) === stamp) next[id] = stamp
            else changed = true
          }
          if (changed) commitPersisted({ ...saved, dismissed: next })
        }, [sessions, statusMap, saved])

        useEffect(() => {
          if (undoState === null) return
          const timer = window.setTimeout(() => setUndoState(null), 5000)
          return () => { window.clearTimeout(timer) }
        }, [undoState])

        const openSession = (id) => {
          try {
            ctx.uiWorkspace.openSession(id)
          } catch (error) {
            console.warn('[dsh-active-sessions] could not open session:', error)
          }
        }

        const dropActive = (row) => {
          const stamp = stampOf(row.summary, statusMap.get(row.id))
          const previous = { alwaysActive: persisted.alwaysActive, dismissed: persisted.dismissed }
          commitPersisted({
            ...persisted,
            alwaysActive: persisted.alwaysActive.filter(id => id !== row.id),
            dismissed: { ...persisted.dismissed, [row.id]: stamp },
          })
          setUndoState({ id: row.id, previous })
        }

        const toggleAlways = (row) => {
          const on = persisted.alwaysActive.includes(row.id)
          const nextAlways = on
            ? persisted.alwaysActive.filter(id => id !== row.id)
            : [...persisted.alwaysActive, row.id]
          const nextDismissed = { ...persisted.dismissed }
          if (!on) delete nextDismissed[row.id]
          commitPersisted({ ...persisted, alwaysActive: nextAlways, dismissed: nextDismissed })
        }

        if (!props.wide) return null
        const collapsed = saved.collapsed === true

        const currentId = Object.values(sessions.byId || {}).find(row => ((row.retainedBy || {}).mainView || 0) > 0)

        return h(React.Fragment, null,
          h('style', { 'data-dsh-active-sessions': 'true' }, CSS),
          h('section', { className: 'dsh-active-sessions', 'aria-label': tr('section'), 'data-collapsed': collapsed ? 'true' : undefined },
            h('div', { className: 'dsh-active-sessions__header' },
              h('button', {
                type: 'button',
                className: 'dsh-active-sessions__toggle',
                'aria-expanded': !collapsed,
                'aria-label': collapsed ? tr('section.expand') : tr('section.collapse'),
                onClick: () => commitPersisted({ ...persisted, collapsed: !collapsed }),
              },
              h('span', { className: 'dsh-active-sessions__chevron', 'data-collapsed': collapsed ? 'true' : 'false', 'aria-hidden': 'true' }, h(ChevronIcon)),
              h('span', { className: 'dsh-active-sessions__title' }, tr('section')),
              h('span', { className: 'dsh-active-sessions__count', 'aria-label': String(rows.length) }, String(rows.length)),
              ),
            ),
            !collapsed && (rows.length === 0
              ? h('p', { className: 'dsh-active-sessions__empty' }, tr('section.empty'))
              : h('ul', { className: 'dsh-active-sessions__list', role: 'list' },
              rows.map(row => {
                const title = (row.summary.title && row.summary.title.trim())
                  || row.summary.displayTitle
                  || row.id
                const workspaceItem = (workspaces.items || []).find(w => Array.isArray(w.sessionIds) && w.sessionIds.includes(row.id))
                const workspaceName = workspaceItem && workspaceItem.title ? workspaceItem.title : ''
                const statusLabel = tr('status.' + row.kind)
                const metaText = statusLabel
                const isCurrent = currentId !== undefined && currentId.id === row.id
                return h('li', { className: 'dsh-active-sessions__item', key: row.id },
                  h('div', {
                    className: 'dsh-active-sessions__row',
                    'data-active-session-id': row.id,
                    'data-current': isCurrent ? 'true' : undefined,
                    'data-always': row.pinned ? 'true' : undefined,
                    onClick: (event) => {
                      if (event.target instanceof Element && event.target.closest('button') !== null) return
                      openSession(row.id)
                    },
                  },
                  h('span', { className: 'dsh-active-sessions__dot', 'data-kind': row.kind, 'aria-hidden': 'true' }),
                  h('button', {
                    type: 'button',
                    className: 'dsh-active-sessions__titleButton',
                    title: workspaceName !== '' ? title + ' — ' + workspaceName : title,
                    'aria-description': workspaceName !== '' ? workspaceName : undefined,
                    onClick: () => { openSession(row.id) },
                  }, title),
                  row.pinned && h('span', { className: 'dsh-active-sessions__pinmark', title: tr('action.always'), 'aria-label': tr('action.always') }, h(AlwaysIcon)),
                  h('span', { className: 'dsh-active-sessions__meta' }, metaText),
                  h('span', { className: 'dsh-active-sessions__actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-active-sessions__action',
                      title: tr('action.locate') + '：' + tr('hint.locate'),
                      'aria-label': tr('action.locate'),
                      onClick: (event) => { event.stopPropagation(); locateWorkspace(row.id, workspaces, props.actions, openSession) },
                    }, h(LocateIcon)),
                    h('button', {
                      type: 'button',
                      className: 'dsh-active-sessions__action',
                      title: tr('action.drop') + '：' + tr('hint.drop'),
                      'aria-label': tr('action.drop'),
                      onClick: (event) => { event.stopPropagation(); dropActive(row) },
                    }, h(DropIcon)),
                    h('button', {
                      type: 'button',
                      className: 'dsh-active-sessions__action',
                      title: row.pinned ? tr('action.alwaysCancel') : tr('action.always') + '：' + tr('hint.always'),
                      'aria-label': tr('action.always'),
                      'aria-pressed': row.pinned,
                      'data-pressed': row.pinned ? 'true' : undefined,
                      onClick: (event) => { event.stopPropagation(); toggleAlways(row) },
                    }, h(AlwaysIcon)),
                  ),
                ))
              }))),
            undoState !== null && h('div', { className: 'dsh-active-sessions__notice', role: 'status' },
              h('span', null, tr('section.dropped')),
              h('button', {
                type: 'button',
                className: 'dsh-active-sessions__undo',
                onClick: () => {
                  commitPersisted({
                    ...persisted,
                    alwaysActive: undoState.previous.alwaysActive,
                    dismissed: undoState.previous.dismissed,
                  })
                  setUndoState(null)
                },
              }, tr('section.undo')),
            ),
          ),
        )
      }

      function ActiveSessionsSettingsPage() {
        const saved = useSyncExternalStore(subscribePersisted, getPersisted, getPersisted)
        const [draft, setDraft] = useState(String(saved.recentActiveMinutes))
        useEffect(() => { setDraft(String(saved.recentActiveMinutes)) }, [saved.recentActiveMinutes])
        const applyDraft = (raw) => {
          setDraft(raw)
          if (String(raw).trim() === '') return
          const number = Number(raw)
          if (Number.isInteger(number) && number >= 0 && number <= 1440) {
            commitPersisted({ ...saved, recentActiveMinutes: number })
          }
        }
        return h(React.Fragment, null,
          h('style', { 'data-dsh-active-sessions': 'true' }, CSS),
          h('section', { className: 'dsh-active-settings', 'aria-label': tr('settings.title') },
            h('h2', { className: 'dsh-active-settings__title' }, tr('settings.title')),
            h('p', { className: 'dsh-active-settings__description' }, tr('settings.description')),
            h('div', { className: 'dsh-active-settings__row' },
              h('div', null,
                h('label', { className: 'dsh-active-settings__label', htmlFor: 'dsh-active-sessions-window' }, tr('settings.window')),
                h('p', { className: 'dsh-active-settings__hint' }, tr('settings.windowHint')),
              ),
              h('div', { className: 'dsh-active-settings__control' },
                h('input', {
                  id: 'dsh-active-sessions-window',
                  className: 'dsh-active-settings__input',
                  type: 'number',
                  min: 0,
                  max: 1440,
                  step: 1,
                  value: draft,
                  'aria-label': tr('settings.window'),
                  onChange: (event) => applyDraft(event.target.value),
                  onBlur: () => setDraft(String(saved.recentActiveMinutes)),
                }),
                h('span', null, tr('settings.unit')),
              ),
            ),
            h('button', {
              type: 'button',
              className: 'dsh-active-settings__reset',
              onClick: () => commitPersisted({
                ...emptyPersisted(),
                recentActiveMinutes: saved.recentActiveMinutes,
              }),
            }, tr('settings.reset')),
          ),
        )
      }

      ctx.effect(() => {
        let record = null
        const tryWrap = () => {
          if (record !== null) return
          const entries = ctx.slots.entries('sidebar.workspaces')
          const target = entries.find(entry => entry.component && !entry.component.__dshActiveSessionsWrapped)
          if (target === undefined) return
          const original = target.component
          const Wrapped = function ActiveSessionsWorkspaceBrowser(props) {
            return h(React.Fragment, null,
              h(ActiveSessionsArea, props),
              h(original, props),
            )
          }
          Wrapped.displayName = 'ActiveSessionsWorkspaceBrowser'
          Wrapped.__dshActiveSessionsWrapped = true
          target.component = Wrapped
          record = { target, original, wrapped: Wrapped }
        }
        tryWrap()
        const stop = ctx.slots.subscribe('sidebar.workspaces', tryWrap)
        return () => {
          stop()
          if (record !== null && record.target.component === record.wrapped) {
            record.target.component = record.original
          }
          record = null
        }
      }, 'dsh-active-sessions: sidebar workspaces section')

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'dsh-active-sessions',
        order: 50,
        label: () => tr('settings.nav'),
      }, ActiveSessionsSettingsPage))
    }

    return { inject: ['slots', 'locale', 'uiWorkspace'], apply }
  },
})
