import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const server = await preview({ preview: { host: '127.0.0.1', port: 4193, strictPort: true } })
const base = 'http://127.0.0.1:4193/wine-cellar/'
const folder = '2026-09-11T12-30'
const dbPath = 'app:/backups/' + folder + '/db.json'
const files = new Map()
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => { console.error(e.message); process.exitCode = 1 })
  // No network access outside the preview. Both Disk API calls and file transfers are mocked.
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.searchParams.get('path')
    if (req.url().startsWith(base)) return route.continue()
    if (url.hostname === 'cloud-api.yandex.net') {
      if (/\/(upload|download)$/.test(url.pathname)) {
        return route.fulfill({ json: { href: base + '../files?path=' + encodeURIComponent(path) } })
      }
      return route.fulfill({ json: { _embedded: {items:[{type:'dir',name:folder}]} } })
    }
    if (url.origin !== new URL(base).origin || url.pathname !== '/files') return route.abort()
    if (req.method() === 'PUT') {
      files.set(path, req.postDataBuffer())
      return route.fulfill({ status:201 })
    }
    if (!files.has(path)) return route.fulfill({ status:404 })
    return route.fulfill({ body:files.get(path), contentType:path.endsWith('.jpg')?'image/png':'application/json' })
  })
  await page.goto(base + '#/settings/backup')
  const button = name => page.getByRole('button', {name, exact:true})
  await page.evaluate(() => {
    localStorage.setItem('ya_token', JSON.stringify({token:'test-only',expiresAt:Date.now()+600000}))
  })
  await page.reload()
  await button('Сделать бэкап сейчас').click()
  await page.getByText('В погребе пока нечего сохранять',{exact:true}).waitFor()
  assert.equal(files.size,0)
  console.log('No backup from empty installation OK')
  await page.goto(base + '#/add')
  await page.getByPlaceholder('Barolo Bussia').fill('Before')
  await button('В погреб').click()
  await page.waitForURL(/#\/wine\//)
  await page.goto(base+'#/settings/backup')
  await button('Сделать бэкап сейчас').click()
  await page.getByText('Бэкап готов',{exact:true}).waitFor()
  const original = JSON.parse([...files.entries()].find(([key])=>key.endsWith('/db.json'))[1])
  assert.equal(original._backup.counts.wines,1)
  const read = () => page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const req = indexedDB.open('pogreb')
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction([...db.objectStoreNames])
    const rows = await Promise.all([...db.objectStoreNames].map(name => new Promise(resolve => {
      const req = tx.objectStore(name).getAll()
      req.onsuccess = () => resolve([name,req.result])
    })))
    db.close()
    const data = Object.fromEntries(rows)
    for (const p of data.photos) p.blob = [...new Uint8Array(await p.blob.arrayBuffer())]
    return data
  })
  const before = await read()
  const legacy = structuredClone(original)
  delete legacy._backup
  legacy.wines[0].name = 'After'
  legacy.photos = [{id:'image1',wineId:legacy.wines[0].id,kind:'label',order:0}]
  const restore = async dump => {
    files.set(dbPath,Buffer.from(JSON.stringify(dump)))
    await button('Восстановить из копии').click()
    await button('2026-09-11 · 12:30').click()
  }
  const reject = async (label,dump) => {
    await restore(dump)
    await page.getByRole('alert').filter({hasText:/не изменились/}).waitFor()
    assert.deepEqual(await read(),before,label)
    console.log(label,'OK')
  }
  const missing = {...legacy}
  delete missing.tastings
  await reject('Empty object',{})
  await reject('Missing table',missing)
  await reject('Wrong type',{...legacy,meta:{}})
  await reject('Wrong schema',{...original,_backup:{...original._backup,schema:999}})
  await reject('Wrong count',{...original,wines:[]})
  await reject('No collection',{...legacy,wines:[],photos:[]})
  await reject('Duplicate IDs',{...legacy,wines:[...legacy.wines,...legacy.wines]})
  await reject('Missing wine',{...legacy,tastings:[{id:'t',wineId:'unknown'}]})
  await reject('Missing photo',legacy)
  files.set('app:/photos/image1.jpg',Buffer.from('bad file'))
  await reject('Corrupt photo',legacy)
  const picture = await page.locator('h1').first().screenshot()
  files.set('app:/photos/image1.jpg',picture)
  // Fail after the wines have been replaced, in the same IndexedDB transaction.
  await page.evaluate(() => {
    const clear = IDBObjectStore.prototype.clear
    IDBObjectStore.prototype.clear = function () {
      if (this.name === 'photos') {
        IDBObjectStore.prototype.clear = clear
        throw new DOMException('Test write failure','QuotaExceededError')
      }
      return clear.call(this)
    }
  })
  page.once('dialog',d=>d.accept())
  await reject('Transaction rollback',legacy)
  page.once('dialog',d=>d.dismiss())
  await restore(legacy)
  await button('Восстановить из копии').waitFor()
  await page.waitForFunction(()=>![...document.querySelectorAll('button')].some(b=>b.disabled))
  assert.deepEqual(await read(),before)
  console.log('Cancel OK')
  for (const dump of [legacy,original]) {
    page.once('dialog',d=>d.accept())
    const reload = page.waitForEvent('load')
    await restore(dump)
    await reload
    const result = await read()
    assert.deepEqual(result.wines,dump.wines)
    assert.equal(result.photos.length,dump.photos.length)
    if (dump === legacy) assert.deepEqual(result.photos[0].blob,[...picture])
    console.log(dump === legacy ? 'Legacy with photo OK' : 'New format round trip OK')
  }
} finally {
  await browser?.close()
  server.httpServer.close()
}
