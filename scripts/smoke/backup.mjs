import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const server = await preview({ preview: { host: '127.0.0.1', port: 4193, strictPort: true } })
const base = 'http://127.0.0.1:4193/wine-cellar/'
const folder = '2026-09-11T12-30'
const dbPath = 'app:/backups/' + folder + '/db.json'
const files = new Map()
const attempts = new Map()
let broken = true
let blocked = false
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
      if (blocked === 'api') return route.abort()
      if (path === 'app:/photos' && url.searchParams.has('offset')) {
        const offset = Number(url.searchParams.get('offset'))
        const all = [...files].filter(([key])=>key.startsWith('app:/photos/')).map(([key,data])=>({
          type:'file', name:key.split('/').pop(), size:data.length, sha256:createHash('sha256').update(data).digest('hex')
        }))
        return route.fulfill({json:{_embedded:{offset,total:all.length,items:all.slice(offset,offset+50)}}})
      }
      if (url.pathname.endsWith('/download') && !files.has(path)) return route.fulfill({status:404})
      if (url.searchParams.has('fields') && files.has(path)) {
        const data = files.get(path)
        return route.fulfill({ json:{size:data.length,sha256:createHash('sha256').update(data).digest('hex')} })
      }
      if (/\/(upload|download)$/.test(url.pathname)) {
        return route.fulfill({ json: { href: base + '../files?path=' + encodeURIComponent(path) } })
      }
      return route.fulfill({ json: { _embedded: {items:[{type:'dir',name:folder}]} } })
    }
    if (url.origin !== new URL(base).origin || url.pathname !== '/files') return route.abort()
    if (req.method() === 'PUT') {
      attempts.set(path, (attempts.get(path) ?? 0) + 1)
      if (path.endsWith('/pic5.jpg') && attempts.get(path) === 1) return route.fulfill({status:423})
      if (path.endsWith('/pic6.jpg') && attempts.get(path) === 1) {
        files.set(path, req.postDataBuffer())
        return route.fulfill({status:423})
      }
      if (broken && path.includes('/broken')) return route.fulfill({ status:403 })
      if (path.endsWith('/slow.jpg') && attempts.get(path) === 1) return route.fulfill({ status:503 })
      files.set(path, req.postDataBuffer())
      return route.fulfill({ status:201 })
    }
    if (blocked && path === 'app:/photos-index.json') return route.abort()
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
  // Repeat the phone case with 95 photos, three errors and one temporary outage.
  await page.evaluate(async bytes => {
    const db = await new Promise(resolve => {
      const req = indexedDB.open('pogreb')
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction(['wines','photos','meta'],'readwrite')
    tx.objectStore('meta').put({key:'backupStatus',value:{at:new Date().toISOString(),status:'ok'}})
    const wines = tx.objectStore('wines').getAll()
    wines.onsuccess = () => {
      for (let i=0;i<95;i++) {
        const id = i<3 ? 'broken'+i : i===3 ? 'slow' : 'pic'+i
        tx.objectStore('photos').put({id,wineId:wines.result[0].id,kind:'label',order:i,
          blob:new Blob([Uint8Array.from(bytes)],{type:'image/png'})})
      }
    }
    await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=fail})
    db.close()
  }, [...picture])
  const full = () => [...files].filter(([key])=>key.endsWith('/db.json'))
  const prior = full()
  await button('Сделать бэкап сейчас').click()
  await page.getByText(/Не загружено фото — 3/).waitFor({timeout:30000})
  assert.equal(await page.getByText(/Before · этикетка · ошибка Диска 403/).count(),3)
  const partial = JSON.parse(files.get('app:/collection-partial.json'))
  assert.equal(partial._partial.failures.length,3)
  assert.equal(partial.photos.length,95)
  assert.deepEqual(partial.wines,original.wines)
  assert.deepEqual(full(),prior)
  assert.equal(attempts.get('app:/photos/slow.jpg'),2)
  assert.equal(attempts.get('app:/photos/pic5.jpg'),2)
  assert.equal(attempts.get('app:/photos/pic6.jpg'),1)
  console.log('423 retry and already stored photo verified OK')
  // The shared index also keeps images from older snapshots.
  const uploaded = () => {
    const index = new Set(JSON.parse(files.get('app:/photos-index.json')))
    return partial.photos.filter(p=>index.has(p.id)).length
  }
  assert.equal(uploaded(),92)
  console.log('95 photos, 3 failures, automatic retry, separate data file OK')
  broken = false
  await button('Сделать бэкап сейчас').click()
  await page.getByText('Бэкап готов',{exact:true}).waitFor()
  assert.equal(attempts.get('app:/photos/pic4.jpg'),1)
  assert.equal(attempts.get('app:/photos/broken0.jpg'),2)
  assert.equal(uploaded(),95)
  assert.ok(full().some(([,file])=>JSON.parse(file)._backup?.counts.photos===95))
  console.log('Only 3 remaining photos retried, full backup OK')
  await page.getByText('Бэкап готов',{exact:true}).waitFor({state:'hidden'})
  const indexWrites = attempts.get('app:/photos-index.json')
  blocked = true
  files.delete('app:/photos/pic4.jpg')
  await button('Сделать бэкап сейчас').click()
  await page.getByText('Бэкап готов',{exact:true}).waitFor()
  assert.equal(attempts.get('app:/photos/pic4.jpg'),2)
  assert.equal(attempts.get('app:/photos/pic7.jpg'),1)
  assert.equal(attempts.get('app:/photos-index.json'),indexWrites)
  console.log('Blocked index download, paged photo listing and missing file OK')
  blocked = 'api'
  await button('Сделать бэкап сейчас').click()
  await page.getByText(/Неудачная попытка/).waitFor()
  await page.getByText(/API Яндекс.Диска.*Создание полной копии/).waitFor()
  assert.equal(await page.getByText(/Последний бэкап/).count(),0)
  console.log('API error and backup status OK')
} finally {
  await browser?.close()
  server.httpServer.close()
}
