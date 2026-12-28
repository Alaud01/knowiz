// Feeds the real renderer the fixture in data.json, with no network or provider.
const data = require('./data.json')
const sub = () => () => {}
const empty = async () => []
window.knowiz = {
  platform: 'darwin',
  getSettings: async () => ({ provider: 'demo' }),
  listRuns: empty,
  onProgress: sub,
  saveRun: empty,
  setWindowTheme: empty,
  collectCorpus: async () => data.corpus,
  fromSaved: async (a, b, key) => data[key],
  follows: { onOpen: sub, onChanged: sub, takeOpen: async () => null, overview: async () => ({ follows: {}, summaries: {} }) }
}
