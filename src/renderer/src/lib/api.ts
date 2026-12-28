export const api = window.knowiz

export const newRunId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
