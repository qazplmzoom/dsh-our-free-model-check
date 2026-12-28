// 浏览器半边：聊天输入框旁的「检测免费模型」按钮 + 结果面板。
// 只和宿主半边的 /api/our-free-model-check 接口通信，不直接接触模型服务。

window.__ModuleLoader__.load({
  id: 'dsh-our-free-model-check',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    const { useEffect, useRef, useSyncExternalStore } = React
    const h = React.createElement
    const inject = ['slots']
    const API = '/api/our-free-model-check'
    const POLL_MS = 700

    const STATUS_LABELS = {
      available: '可用',
      rate_limited: '限流/额度用尽',
      timeout: '请求超时',
      network_error: '网络连接失败',
      server_error: '上游服务错误',
      empty_response: '空响应',
      region_blocked: '地区受限',
      unavailable: '模型不可用',
      disabled: '插件已停用',
      auth_error: '认证/权限问题',
      no_adapter: '提供方未注册',
      error: '其他错误',
      tool_only: '仅支持工具调用',
      skipped: '未测试',
    }

    const STYLES = `
.ofmc-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.ofmc-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.05));
  border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.16));
}
.ofmc-btn:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, #4d6bfe);
  outline-offset: 2px;
}
.ofmc-btn-icon { flex: none; }
.ofmc-btn[data-status="done"] .ofmc-btn-icon { color: var(--dsw-alias-state-success-primary, #1f9d63); }
.ofmc-btn[data-status="running"] .ofmc-btn-icon { color: var(--dsw-alias-state-business-primary, #4d6bfe); }
.ofmc-btn[data-status="error"] .ofmc-btn-icon { color: var(--dsw-alias-state-error-primary, #d64545); }
.ofmc-spin { animation: ofmc-spin 0.9s linear infinite; }
@keyframes ofmc-spin { to { transform: rotate(360deg); } }

.ofmc-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(10, 14, 26, 0.44);
  backdrop-filter: blur(2px);
}
.ofmc-dialog {
  display: flex;
  flex-direction: column;
  width: min(780px, 100%);
  max-height: min(88vh, 920px);
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: var(--dsw-radius-panel, 18px);
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #1f2328);
  box-shadow: var(--dsw-elevation-prominent, 0 24px 80px rgba(0, 0, 0, 0.28));
  outline: none;
}
.ofmc-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 20px 22px 15px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.08));
}
.ofmc-header-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.ofmc-header-text { min-width: 0; flex: 1; }
.ofmc-title { font-size: 17px; font-weight: 650; line-height: 1.35; }
.ofmc-subtitle {
  margin-top: 3px;
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 12.5px;
  line-height: 1.45;
}
.ofmc-close {
  flex: none;
  width: 30px;
  height: 30px;
  margin: -2px -4px 0 0;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666);
  font: inherit;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}
.ofmc-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.05)); }

.ofmc-body {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 22px 4px;
}
.ofmc-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.ofmc-stat {
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.06));
}
.ofmc-stat-label {
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 12px;
  white-space: nowrap;
}
.ofmc-stat-value {
  margin-top: 3px;
  font-size: 28px;
  font-weight: 700;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.ofmc-stat-ok .ofmc-stat-value { color: var(--dsw-alias-state-success-primary, #1f9d63); }
.ofmc-stat-warn .ofmc-stat-value { color: var(--dsw-alias-state-warn-primary, #b7791f); }
.ofmc-stat-bad .ofmc-stat-value { color: var(--dsw-alias-state-error-primary, #d64545); }
.ofmc-meta-line {
  margin-bottom: 8px;
  color: var(--dsw-alias-label-tertiary, #888);
  font-size: 12px;
  line-height: 1.5;
}
.ofmc-inline-error {
  margin: 8px 0;
  padding: 9px 11px;
  border: 1px solid var(--dsw-alias-state-error-primary, #d64545);
  border-radius: 10px;
  color: var(--dsw-alias-state-error-primary, #d64545);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.ofmc-empty {
  padding: 16px 0 12px;
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 13px;
  line-height: 1.6;
}
.ofmc-section { margin-top: 14px; }
.ofmc-section-title {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 3px;
  font-size: 14px;
  font-weight: 650;
}
.ofmc-section-title svg { flex: none; }
.ofmc-icon-ok { color: var(--dsw-alias-state-success-primary, #1f9d63); }
.ofmc-icon-warn { color: var(--dsw-alias-state-warn-primary, #b7791f); }
.ofmc-icon-bad { color: var(--dsw-alias-state-error-primary, #d64545); }
.ofmc-list { margin: 0; padding: 0; }
.ofmc-row {
  padding: 9px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.13));
}
.ofmc-row:last-child { border-bottom: 0; }
.ofmc-row-main {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.ofmc-name {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.ofmc-row-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding-top: 1px;
}
.ofmc-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
}
.ofmc-pill-ok { color: var(--dsw-alias-state-success-primary, #1f9d63); }
.ofmc-pill-warn { color: var(--dsw-alias-state-warn-primary, #b7791f); }
.ofmc-pill-bad { color: var(--dsw-alias-state-error-primary, #d64545); }
.ofmc-latency {
  color: var(--dsw-alias-label-tertiary, #888);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ofmc-meta {
  margin-top: 2px;
  color: var(--dsw-alias-label-tertiary, #888);
  font-size: 11.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.ofmc-detail {
  margin-top: 2px;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 11.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ofmc-running { padding: 10px 0 18px; }
.ofmc-running-head { display: flex; align-items: center; gap: 11px; }
.ofmc-running-head svg { flex: none; color: var(--dsw-alias-state-business-primary, #4d6bfe); }
.ofmc-running-title { font-size: 14px; font-weight: 600; line-height: 1.45; }
.ofmc-running-sub {
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 12.5px;
  line-height: 1.45;
}
.ofmc-progress {
  height: 8px;
  margin-top: 15px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.16);
}
.ofmc-progress > div {
  height: 100%;
  border-radius: inherit;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  transition: width 0.25s ease;
}
.ofmc-running-hint {
  margin-top: 9px;
  color: var(--dsw-alias-label-tertiary, #888);
  font-size: 12px;
  line-height: 1.55;
}
.ofmc-error {
  margin: 6px 0 14px;
  padding: 11px 12px;
  border: 1px solid var(--dsw-alias-state-error-primary, #d64545);
  border-radius: 10px;
  color: var(--dsw-alias-state-error-primary, #d64545);
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.ofmc-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 13px 22px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.08));
}
.ofmc-note {
  flex: 1 1 280px;
  color: var(--dsw-alias-label-tertiary, #888);
  font-size: 11.5px;
  line-height: 1.5;
}
.ofmc-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  margin-left: auto;
}
.ofmc-btn-primary {
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-button-primary-fill, #4d6bfe);
  color: var(--dsw-alias-label-primary-inverted, #fff);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.ofmc-btn-primary:hover { background: var(--dsw-alias-button-primary-hover, #3f5be8); }
.ofmc-btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }
.ofmc-btn-primary:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #4d6bfe); outline-offset: 2px; }
.ofmc-btn-ghost {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.ofmc-btn-ghost:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.05)); }
.ofmc-btn-ghost:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #4d6bfe); outline-offset: 2px; }
@media (max-width: 640px) {
  .ofmc-backdrop { padding: 10px; align-items: flex-end; }
  .ofmc-dialog { max-height: 92vh; border-radius: 18px 18px 12px 12px; }
  .ofmc-header { padding: 16px 16px 12px; }
  .ofmc-body { padding: 12px 16px 2px; }
  .ofmc-footer { padding: 11px 16px 14px; }
  .ofmc-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ofmc-stat-value { font-size: 24px; }
}
`

    // ── shared client store ─────────────────────────────────────────────────
    let store = {
      visible: false,
      status: 'idle',
      runId: null,
      startedAt: null,
      finishedAt: null,
      progress: { done: 0, total: 0 },
      report: null,
      error: null,
    }
    const listeners = new Set()
    let pollTimer = null
    let pollInFlight = false
    let consecutivePollErrors = 0
    let hydrationStarted = false

    function subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }

    function getSnapshot() {
      return store
    }

    function update(patch) {
      let changed = false
      for (const key of Object.keys(patch)) {
        if (store[key] !== patch[key]) {
          changed = true
          break
        }
      }
      if (!changed) return
      store = { ...store, ...patch }
      for (const listener of [...listeners]) {
        try { listener() } catch { /* a listener must not break the store */ }
      }
    }

    function useStore() {
      return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    async function fetchJson(path, init) {
      const response = await fetch(API + path, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...init,
      })
      let data = null
      try { data = await response.json() } catch { /* non-JSON failure body */ }
      if (!response.ok) {
        const message = data && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`
        throw new Error(message)
      }
      return data
    }

    function applyServerSnapshot(snap) {
      if (snap === null || typeof snap !== 'object') return
      const progress = snap.progress !== null && typeof snap.progress === 'object' ? snap.progress : {}
      update({
        status: typeof snap.status === 'string' ? snap.status : 'idle',
        runId: typeof snap.runId === 'string' ? snap.runId : null,
        startedAt: typeof snap.startedAt === 'number' ? snap.startedAt : null,
        finishedAt: typeof snap.finishedAt === 'number' ? snap.finishedAt : null,
        progress: {
          done: Number.isFinite(Number(progress.done)) ? Number(progress.done) : 0,
          total: Number.isFinite(Number(progress.total)) ? Number(progress.total) : 0,
        },
        report: snap.report !== null && typeof snap.report === 'object' ? snap.report : null,
        error: typeof snap.error === 'string' ? snap.error : null,
      })
    }

    function stopPolling() {
      if (pollTimer !== null) {
        clearTimeout(pollTimer)
        pollTimer = null
      }
    }

    function schedulePoll() {
      if (pollTimer !== null) return
      pollTimer = setTimeout(pollOnce, POLL_MS)
    }

    function ensurePolling() {
      if (pollTimer === null && !pollInFlight) schedulePoll()
    }

    async function pollOnce() {
      pollTimer = null
      if (pollInFlight) {
        schedulePoll()
        return
      }
      pollInFlight = true
      try {
        const snap = await fetchJson('/status')
        consecutivePollErrors = 0
        applyServerSnapshot(snap)
        if (snap.status === 'running') schedulePoll()
      } catch (error) {
        consecutivePollErrors += 1
        if (store.status === 'running' && consecutivePollErrors < 5) {
          schedulePoll()
        } else {
          stopPolling()
          update({ status: 'error', error: `无法读取检测状态：${error?.message ?? error}` })
        }
      } finally {
        pollInFlight = false
      }
    }

    async function beginCheck() {
      stopPolling()
      consecutivePollErrors = 0
      update({
        visible: true,
        status: 'running',
        runId: null,
        startedAt: Date.now(),
        finishedAt: null,
        progress: { done: 0, total: 0 },
        report: null,
        error: null,
      })
      try {
        const snap = await fetchJson('/run', { method: 'POST' })
        applyServerSnapshot(snap)
        if (snap.status === 'running') schedulePoll()
      } catch (error) {
        update({ status: 'error', error: `启动检测失败：${error?.message ?? error}` })
      }
    }

    async function hydrate() {
      if (hydrationStarted) return
      hydrationStarted = true
      try {
        const snap = await fetchJson('/status')
        if (store.status === 'idle' && store.report === null && store.error === null) {
          applyServerSnapshot(snap)
          if (snap.status === 'running') schedulePoll()
        }
      } catch {
        hydrationStarted = false
      }
    }

    function onButtonClick() {
      if (store.status === 'running') {
        update({ visible: true })
        ensurePolling()
        return
      }
      beginCheck()
    }

    // ── icons ───────────────────────────────────────────────────────────────
    function IconSearch({ size = 14, className = '' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        className, 'aria-hidden': 'true',
      },
        h('circle', { cx: 11, cy: 11, r: 7 }),
        h('path', { d: 'M20 20l-3.8-3.8' }),
      )
    }

    function IconSpinner({ size = 14, className = '' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round',
        className, 'aria-hidden': 'true',
      },
        h('circle', { cx: 12, cy: 12, r: 9, strokeDasharray: '42 16', strokeDashoffset: 6 }),
      )
    }

    function IconCheck({ size = 14, className = '' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        className, 'aria-hidden': 'true',
      },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M8 12.5l2.7 2.7L16 9.5' }),
      )
    }

    function IconAlert({ size = 14, className = '' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        className, 'aria-hidden': 'true',
      },
        h('path', { d: 'M12 3.5l9.5 17H2.5L12 3.5z' }),
        h('path', { d: 'M12 9.5v5' }),
        h('circle', { cx: 12, cy: 17.5, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      )
    }

    function IconBlocked({ size = 14, className = '' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        className, 'aria-hidden': 'true',
      },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M7 7l10 10' }),
      )
    }

    function SectionIcon({ tone }) {
      if (tone === 'ok') return h(IconCheck, { size: 16, className: 'ofmc-icon-ok' })
      if (tone === 'warn') return h(IconAlert, { size: 16, className: 'ofmc-icon-warn' })
      return h(IconBlocked, { size: 16, className: 'ofmc-icon-bad' })
    }

    // ── formatting ──────────────────────────────────────────────────────────
    function formatTime(value) {
      if (typeof value !== 'string' || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      try {
        return date.toLocaleString('zh-CN', {
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        })
      } catch {
        return value
      }
    }

    function formatDuration(value) {
      const seconds = Math.max(0, Number(value) || 0) / 1000
      return seconds >= 60
        ? `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`
        : `${seconds.toFixed(1)}秒`
    }

    function statusTone(status) {
      if (status === 'available') return 'ok'
      if (status === 'rate_limited' || status === 'timeout' || status === 'network_error'
        || status === 'server_error' || status === 'empty_response') return 'warn'
      return 'bad'
    }

    // ── components ──────────────────────────────────────────────────────────
    function CheckButton() {
      const s = useStore()
      useEffect(() => { hydrate() }, [])

      const running = s.status === 'running'
      let label = '检测免费模型'
      let title = '检测 Our Free Model 当前可用的模型'
      let Icon = IconSearch
      if (running) {
        Icon = IconSpinner
        label = s.progress.total > 0 ? `检测中 ${s.progress.done}/${s.progress.total}` : '检测中…'
        title = '正在检测 Our Free Model 免费模型，点击查看进度'
      } else if (s.status === 'error') {
        Icon = IconAlert
        label = '检测失败，重试'
        title = s.error || '点击重新检测'
      } else if (s.status === 'done' && s.report) {
        Icon = IconCheck
        label = `免费模型 ${s.report.availableCount}/${s.report.total}`
        title = `上次检测：${s.report.availableCount}/${s.report.total} 个可用；点击重新检测`
      }

      return h('button', {
        type: 'button',
        className: 'ofmc-btn',
        onClick: onButtonClick,
        title,
        'aria-label': title,
        'aria-busy': running ? 'true' : 'false',
        'data-status': s.status,
        'data-ofmc-button': '',
      },
        h(Icon, { size: 14, className: running ? 'ofmc-btn-icon ofmc-spin' : 'ofmc-btn-icon' }),
        h('span', null, label),
      )
    }

    function Stat({ label, value, tone }) {
      return h('div', { className: `ofmc-stat${tone ? ` ofmc-stat-${tone}` : ''}` },
        h('div', { className: 'ofmc-stat-label' }, label),
        h('div', { className: 'ofmc-stat-value' }, String(value)),
      )
    }

    function Row({ item, showBadge }) {
      const tone = statusTone(item.status)
      return h('div', { className: 'ofmc-row' },
        h('div', { className: 'ofmc-row-main' },
          h('span', { className: 'ofmc-name', title: item.id || undefined }, item.name || item.id || '未知模型'),
          h('div', { className: 'ofmc-row-right' },
            showBadge
              ? h('span', { className: `ofmc-pill ofmc-pill-${tone}`, title: item.detail || undefined }, STATUS_LABELS[item.status] || item.status)
              : null,
            Number.isFinite(Number(item.latencyMs)) && Number(item.latencyMs) > 0
              ? h('span', { className: 'ofmc-latency' }, `${(Number(item.latencyMs) / 1000).toFixed(1)}s`)
              : null,
          ),
        ),
        h('div', { className: 'ofmc-meta' },
          item.providerName || item.provider || '',
          item.id ? ` · ${item.id}` : '',
        ),
        showBadge && item.detail
          ? h('div', { className: 'ofmc-detail', title: item.detail }, item.detail)
          : null,
      )
    }

    function Section({ title, items, tone, showBadge }) {
      if (!Array.isArray(items) || items.length === 0) return null
      return h('section', { className: 'ofmc-section' },
        h('div', { className: 'ofmc-section-title' },
          h(SectionIcon, { tone }),
          h('span', null, `${title}（${items.length}）`),
        ),
        h('div', { className: 'ofmc-list' },
          items.map(item => h(Row, {
            key: `${item.provider || ''}::${item.id || item.name || Math.random()}`,
            item,
            showBadge,
          })),
        ),
      )
    }

    function ReportView({ report }) {
      const providerErrors = Array.isArray(report.providerErrors) ? report.providerErrors : []
      const options = report.options && typeof report.options === 'object' ? report.options : {}
      const timeoutSec = Number.isFinite(Number(options.timeoutMs)) ? Math.round(Number(options.timeoutMs) / 1000) : '?'
      const concurrency = options.concurrency ?? '?'
      return h('div', null,
        h('div', { className: 'ofmc-stats' },
          h(Stat, { label: '检测总数', value: report.total }),
          h(Stat, { label: '当前可用', value: report.availableCount, tone: 'ok' }),
          h(Stat, { label: '暂时不可用', value: Array.isArray(report.transient) ? report.transient.length : 0, tone: 'warn' }),
          h(Stat, { label: '当前不可用', value: Array.isArray(report.blocked) ? report.blocked.length : 0, tone: 'bad' }),
        ),
        h('div', { className: 'ofmc-meta-line' },
          `检测时间 ${formatTime(report.checkedAt) || '刚刚'} · 耗时 ${formatDuration(report.durationMs)} · 并发 ${concurrency} · 单模型超时 ${timeoutSec} 秒`,
        ),
        providerErrors.length > 0
          ? h('div', { className: 'ofmc-inline-error' },
            `获取模型列表时出错：${providerErrors.map(error => `${error.provider}: ${error.message}`).join('；')}`)
          : null,
        report.total === 0
          ? h('div', { className: 'ofmc-empty' }, '未发现 Our Free Model 当前公布的模型。请确认 dsh-our-free-model 插件已安装并启用。')
          : null,
        report.total > 0 && report.availableCount === 0
          ? h('div', { className: 'ofmc-empty' }, '本次没有检测到可用模型。')
          : null,
        h(Section, { title: '当前可用', items: report.available, tone: 'ok', showBadge: false }),
        h(Section, { title: '暂时不可用', items: report.transient, tone: 'warn', showBadge: true }),
        h(Section, { title: '当前不可用', items: report.blocked, tone: 'bad', showBadge: true }),
      )
    }

    function RunningView({ progress }) {
      const total = Number(progress?.total) || 0
      const done = Number(progress?.done) || 0
      const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
      return h('div', { className: 'ofmc-running' },
        h('div', { className: 'ofmc-running-head' },
          h(IconSpinner, { size: 22, className: 'ofmc-spin' }),
          h('div', null,
            h('div', { className: 'ofmc-running-title' }, '正在检测 Our Free Model 免费模型…'),
            h('div', { className: 'ofmc-running-sub' }, total > 0 ? `已测试 ${done} / ${total}` : '正在读取模型列表…'),
          ),
        ),
        h('div', { className: 'ofmc-progress' }, h('div', { style: { width: `${percent}%` } })),
        h('div', { className: 'ofmc-running-hint' },
          total > 0
            ? `共 ${total} 个模型，预计需要几十秒；关闭窗口后仍会在后台继续检测。`
            : '读取模型列表后会自动开始测试；关闭窗口后仍会在后台继续检测。',
        ),
      )
    }

    function CheckOverlay() {
      const s = useStore()
      const dialogRef = useRef(null)

      useEffect(() => {
        if (!s.visible) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') update({ visible: false })
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [s.visible])

      useEffect(() => {
        if (s.visible && dialogRef.current) {
          try { dialogRef.current.focus({ preventScroll: true }) } catch { /* focus is best-effort */ }
        }
      }, [s.visible])

      if (!s.visible) return null

      const running = s.status === 'running'
      const report = s.status === 'done' && s.report !== null && typeof s.report === 'object' ? s.report : null
      const close = () => update({ visible: false })

      let subtitle = 'Our Free Model · DSH'
      if (running) subtitle = '正在逐个测试 Our Free Model 的模型…'
      else if (report) subtitle = `共 ${report.total} 个模型 · 当前可用 ${report.availableCount} 个`
      else if (s.status === 'error') subtitle = '上次检测失败'

      let content
      if (running) content = h(RunningView, { progress: s.progress })
      else if (s.status === 'error') content = h('div', { className: 'ofmc-error' }, s.error || '检测失败，请重试。')
      else if (report) content = h(ReportView, { report })
      else content = h('div', { className: 'ofmc-empty' }, '点击下方按钮开始检测。')

      const startLabel = running ? '检测中…' : s.status === 'error' ? '重试' : s.status === 'done' ? '重新检测' : '开始检测'

      return h('div', {
        className: 'ofmc-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) close()
        },
      },
        h('div', {
          ref: dialogRef,
          className: 'ofmc-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': 'Our Free Model 可用性检测',
          tabIndex: -1,
        },
          h('div', { className: 'ofmc-header' },
            h('div', { className: 'ofmc-header-icon' }, h(IconSearch, { size: 20 })),
            h('div', { className: 'ofmc-header-text' },
              h('div', { className: 'ofmc-title' }, '免费模型可用性检测'),
              h('div', { className: 'ofmc-subtitle' }, subtitle),
            ),
            h('button', {
              type: 'button', className: 'ofmc-close', onClick: close,
              'aria-label': '关闭', title: '关闭',
            }, '×'),
          ),
          h('div', { className: 'ofmc-body' }, content),
          h('div', { className: 'ofmc-footer' },
            h('div', { className: 'ofmc-note' },
              '每个模型只发送一次极小的 ping 测试请求，会消耗少量额度；结果只代表当前时段和网络出口。',
            ),
            h('div', { className: 'ofmc-footer-actions' },
              h('button', {
                type: 'button',
                className: 'ofmc-btn-primary',
                disabled: running,
                onClick: () => { if (!running) beginCheck() },
                title: running ? '正在检测中' : undefined,
              }, startLabel),
              h('button', {
                type: 'button',
                className: 'ofmc-btn-ghost',
                onClick: close,
              }, running ? '后台运行' : '关闭'),
            ),
          ),
        ),
      )
    }

    function apply(ctx) {
      const slots = ctx.get ? ctx.get('slots') : ctx.slots
      if (slots === undefined || slots === null) return

      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.plugin = 'dsh-our-free-model-check'
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => {
          stopPolling()
          style.remove()
        }
      }, 'our-free-model-check: client styles')

      slots.inject('conversation.input.right', () => slots.register({
        name: 'conversation.input.right',
        id: 'our-free-model-check',
        order: 20,
      }, CheckButton))

      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'our-free-model-check-dialog',
      }, CheckOverlay))
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
