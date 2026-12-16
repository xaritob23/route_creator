import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType:'custom', logLevel:'error', server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true} })
after(() => server.close())
const { loadTheme, saveTheme } = await server.ssrLoadModule('/src/utils/theme.ts')
test('theme preference survives reload, with a safe default when storage is unavailable', () => {
  const previous = globalThis.localStorage
  const data = new Map()
  try {
    globalThis.localStorage = { getItem: key => data.get(key), setItem: (key,value) => data.set(key,value) }
    assert.equal(loadTheme(), 'light')
    saveTheme('dark')
    assert.equal(loadTheme(), 'dark')
    saveTheme('light')
    assert.equal(loadTheme(), 'light')
    globalThis.localStorage = { getItem() { throw Error() }, setItem() { throw Error() } }
    assert.equal(loadTheme(), 'light')
    assert.doesNotThrow(() => saveTheme('dark'))
  } finally { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous }
})
