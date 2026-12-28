import { contextBridge, ipcRenderer } from 'electron'
import type { AppVersion, ChatDelta, KnowizApi, ProgressEvent } from '@shared/types'

const api: KnowizApi = {
  platform: process.platform,
  library: {
    export: request => ipcRenderer.invoke('library:export', request),
    list: query => ipcRenderer.invoke('library:list', query),
    setOpened: (ids, opened) => ipcRenderer.invoke('library:setOpened', ids, opened),
    item: id => ipcRenderer.invoke('library:item', id),
    find: paper => ipcRenderer.invoke('library:find', paper),
    link: input => ipcRenderer.invoke('library:link', input),
    importPdf: input => ipcRenderer.invoke('library:import', input),
    download: url => ipcRenderer.invoke('library:download', url),
    file: hash => ipcRenderer.invoke('library:file', hash),
    open: hash => ipcRenderer.invoke('library:open', hash),
    edit: (id, patch) => ipcRenderer.invoke('library:edit', id, patch),
    remove: id => ipcRenderer.invoke('library:remove', id),
    clearIndex: () => ipcRenderer.invoke('library:clear'),
    analyze: (...args) => ipcRenderer.invoke('library:analyze', ...args),
  },
  follows: {
    overview: () => ipcRenderer.invoke('follow:overview'),
    set: (topicId, topic, schedule, since) => ipcRenderer.invoke('follow:set', topicId, topic, schedule, since),
    pause: (topicId, paused) => ipcRenderer.invoke('follow:pause', topicId, paused),
    stop: (topicId) => ipcRenderer.invoke('follow:stop', topicId),
    runNow: (topicId) => ipcRenderer.invoke('follow:runNow', topicId),
    editions: (topicId) => ipcRenderer.invoke('follow:editions', topicId),
    markRead: (topicId, editionId) => ipcRenderer.invoke('follow:markRead', topicId, editionId),
    markAdded: (topicId, editionId, keys) => ipcRenderer.invoke('follow:markAdded', topicId, editionId, keys),
    setSuggestion: (topicId, editionId, id, status) => ipcRenderer.invoke('follow:suggestion', topicId, editionId, id, status),
    emailDraft: (topicId, editionId) => ipcRenderer.invoke('follow:email', topicId, editionId),
    takeOpen: () => ipcRenderer.invoke('follow:takeOpen'),
    onChanged: (cb) => {
      const handler = (_: unknown, topicId: string) => cb(topicId)
      ipcRenderer.on('follow:changed', handler)
      return () => ipcRenderer.removeListener('follow:changed', handler)
    },
    onOpen: (cb) => {
      const handler = (_: unknown, target: { topicId: string; editionId: string }) => cb(target)
      ipcRenderer.on('follow:open', handler)
      return () => ipcRenderer.removeListener('follow:open', handler)
    },
  },
  appVersion: {
    get: () => ipcRenderer.invoke('appVersion:get'),
    check: () => ipcRenderer.invoke('appVersion:check'),
    openDownload: () => ipcRenderer.invoke('appVersion:openDownload'),
    onChange: (cb) => {
      const handler = (_: unknown, version: AppVersion) => cb(version)
      ipcRenderer.on('appVersion:changed', handler)
      return () => ipcRenderer.removeListener('appVersion:changed', handler)
    },
  },
  setWindowTheme: (mode) => ipcRenderer.invoke('window:theme', mode),
  windowDragStart: () => ipcRenderer.invoke('window:dragStart'),
  windowDragEnd: () => ipcRenderer.invoke('window:dragEnd'),
  titleBarDoubleClick: () => ipcRenderer.invoke('window:titleDoubleClick'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  opensAtLogin: () => ipcRenderer.invoke('startup:get'),
  setOpensAtLogin: (on) => ipcRenderer.invoke('startup:set', on),
  providerStatus: () => ipcRenderer.invoke('provider:status'),
  setKey: (p, k) => ipcRenderer.invoke('provider:setKey', p, k),
  clearKey: (p) => ipcRenderer.invoke('provider:clearKey', p),
  lookupUnpaywall: (doi) => ipcRenderer.invoke('access:unpaywall', doi),
  openLibKey: (doi) => ipcRenderer.invoke('access:libkey', doi),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  chatGPTAccount: (action) => ipcRenderer.invoke('chatgpt:account', action),
  cancelChatGPTLogin: () => ipcRenderer.invoke('chatgpt:cancel'),
  copySetupCommand: (text) => ipcRenderer.invoke('agent:copySetup', text),
  installedAgents: () => ipcRenderer.invoke('agent:installed'),

  collectCorpus: (id, t, years) => ipcRenderer.invoke('run:collect', id, t, years),
  chatModels: () => ipcRenderer.invoke('chat:models'),
  atlasChat: (id, r, m, context) => ipcRenderer.invoke('atlas:chat', id, r, m, context),
  onChatDelta: (cb) => {
    const handler = (_: unknown, e: ChatDelta) => cb(e)
    ipcRenderer.on('chat:delta', handler)
    return () => ipcRenderer.removeListener('chat:delta', handler)
  },
  atlasApply: (id, r, change) => ipcRenderer.invoke('atlas:apply', id, r, change),
  matrixAddColumn: (id, r, l, q) => ipcRenderer.invoke('matrix:addColumn', id, r, l, q),
  matrixSnowball: (id, r, p, d) => ipcRenderer.invoke('matrix:snowball', id, r, p, d),
  cancel: (id) => ipcRenderer.invoke('run:cancel', id),

  fromSaved: (id, sourceId, view, draft) => ipcRenderer.invoke('run:fromSaved', id, sourceId, view, draft),
  listRuns: () => ipcRenderer.invoke('runs:list'),
  loadRun: (id) => ipcRenderer.invoke('runs:load', id),
  saveRun: (m, r) => ipcRenderer.invoke('runs:save', m, r),
  deleteRun: (id) => ipcRenderer.invoke('runs:delete', id),
  exportFile: (n, c) => ipcRenderer.invoke('file:export', n, c),

  onProgress: (cb) => {
    const handler = (_: unknown, e: ProgressEvent) => cb(e)
    ipcRenderer.on('progress', handler)
    return () => ipcRenderer.removeListener('progress', handler)
  },
}

contextBridge.exposeInMainWorld('knowiz', api)
