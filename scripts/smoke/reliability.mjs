import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Vite dev exposes the same data modules to the isolated test page. No external traffic.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const base = 'http://127.0.0.1:4195/wine-cellar/'
const server = await createServer({ server: { host:'127.0.0.1', port:4195, strictPort:true, hmr:false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage({serviceWorkers:'block', viewport:{width:375,height:812}})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  let analyses = 0
  const labels = []
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const json = data => route.fulfill({ json:data, headers:{'access-control-allow-origin':'*'} })
    if (url.pathname.includes('/map-styles/')) return json({version:8,sources:{},layers:[{id:'bg',type:'background'}]})
    if (req.url() === base+'blank') return route.fulfill({contentType:'text/html',body:'<body>test</body>'})
    if (req.url().startsWith(base)) return route.continue()
    if (req.resourceType() === 'script') return route.abort()
    if (url.pathname.endsWith('/ai') && req.method()==='POST') {
      const body = req.postDataJSON()
      if (body.kind === 's1') {
        labels.push(body.images.length)
        return json({ok:true,data:{status:'ok', winery:'Demo Vigna',production_address:'Via Test 1'}})
      }
      if (body.kind === 's2') return json({ok:true,data:{known:false}})
      if (body.kind === 's5') {
        analyses++
        return json({ok:true,data:{positions:[
          {name:'Test Rosso',year:2022,winery:'Test House'},
          {name:'Test Rosso',year:2021,winery:'Test House'},
          {name:'Test Rosso',year:2021,winery:'Other House'}
        ]}})
      }
    }
    if (url.hostname === 'nominatim.openstreetmap.org') return json([])
    return json({ok:false,error:'offline'})
  })
  const open = path => page.goto(base+'#'+path)
  const button = name => page.getByRole('button',{name,exact:true})
  const file = {name:'label.png', mimeType:'image/png',
    buffer:(await import('node:fs')).readFileSync('public/icons/icon-192.png')}
  await page.goto(base+'blank')
  const geo = await page.evaluate(async()=>{
    const {db} = await import('/wine-cellar/src/db.js')
    const {geocodeWinery} = await import('/wine-cellar/src/api/geocode.js')
    const {backfillGeocode,confirmLocation} = await import('/wine-cellar/src/data/wineries.js')
    const w = {id:'geo',name:'Demo Vigna',region:'Tuscany',country:'Italy'}
    const addr = {country_code:'it',state:'Tuscany',road:'Via Test',house_number:'1'}
    const vineyard = {name:w.name,type:'winery',address:addr,lat:'43',lon:'11'}
    const house = {...vineyard,name:'Building',type:'house',address:{...addr,house_number:'99'},lat:'44'}
    const real = window.fetch
    let requests = 0
    window.fetch = async url=>{
      if (String(url).endsWith('/geocoder.txt')) return new Response('https://geo.test/search')
      requests++
      const q = new URL(url,location.href).searchParams.get('q')
      return Response.json(q.startsWith('Via Test 99') ? [house] : [vineyard])
    }
    const label = {name:'Test',wineryId:w.id,wineryName:w.name,productionAddress:'Via Test 99'}
    const hints = async()=>({ok:true,data:{known:false}})
    const conflict = await geocodeWinery(w,[label],hints)
    const match = await geocodeWinery(w,[{...label,productionAddress:'Via Test 1'}],hints)
    const multiple = await geocodeWinery(w,[label,{...label,productionAddress:'Via Test 1'}],hints)
    await db.wineries.add({...w,geoAudit:{version:'test'},geoStatus:'approximate',lat:42,lng:10})
    await db.wines.add({...label,id:'geoBottle',status:'cellar'})
    await backfillGeocode()
    const old = await db.wineries.get(w.id)
    await confirmLocation(old,null)
    await backfillGeocode()
    const manual = await db.wineries.get(w.id)
    await db.wines.delete('geoBottle')
    await db.wineries.delete(w.id)
    window.fetch = real
    return [conflict.geoStatus,conflict.lat,match.geoStatus,multiple.geoStatus,
      old.lat,old.geoSuggestion?.lat,manual.geoStatus,manual.lat,!!manual.geoSuggestion,requests]
  })
  assert.deepEqual(geo,['approximate',44,'ok','approximate',42,44,'manual',42,false,4])
  console.log('Address conflict, matching site, multiple addresses, audited red and manual points OK')
  const results = await page.evaluate(async () => {
    const {db} = await import('/wine-cellar/src/db.js')
    const {saveWineWithPhotos, addWine, moveTo, updateWine, saveScanRating} = await import('/wine-cellar/src/data/wines.js')
    const {refreshDeepInfo} = await import('/wine-cellar/src/data/deep.js')
    const {totalOf} = await import('/wine-cellar/src/data/tastings.js')
    const {analyzeWineList} = await import('/wine-cellar/src/api/ai.js')
    const blob = new Blob(['test'],{type:'image/png'})
    // A structured clone error on the second image must undo both the first image and wine.
    let rejected = false
    try { await saveWineWithPhotos(null,{name:'fail'},[{blob},{blob:()=>1}]) } catch { rejected = true }
    const empty = rejected && !(await db.wines.count()) && !(await db.photos.count())
    const original = await addWine({id:'trial',name:'Test wine',status:'wishlist',source:'scan',quantity:0,
      year:2020,grapes:[{name:'Test'}],aiDeep:{story:'old'}})
    await addWine({id:'cellar',name:'Cellar',quantity:3})
    await moveTo('cellar','wishlist')
    const back = await moveTo('cellar','unwish')
    const cold = await analyzeWineList([blob])
    await db.tastings.bulkAdd(Array.from({length:11},(_,i)=>({id:'t'+i,wineId:'cellar',totalScore:8,date:new Date().toISOString()})))
    const repeated = await analyzeWineList([blob])
    await analyzeWineList([blob])
    // Controlled late S6 and Vivino responses after editing.
    const real = window.fetch
    let finish
    window.fetch = () => new Promise(resolve=>{finish=resolve})
    const pending = refreshDeepInfo(original)
    await updateWine('trial',{year:2022,vivino:{manual:true,rating:4}})
    finish(Response.json({ok:true,data:{story:'obsolete'}}))
    await pending
    window.fetch = real
    await saveScanRating(original,{manual:false,rating:2})
    const after = await db.wines.get('trial')
    await db.wineries.put({id:'stale',name:'Sample',infoStatus:'loading'})
    await db.restaurantScans.add({id:'menu',date:new Date().toISOString(),photoIds:[],result:{positions:[
      {name:'Test Rosso',year:2021,winery:'Test House',wineId:'trial',savedAs:'wishlist'},
      {name:'No producer',year:2023}
    ]}})
    return {empty, restored:[back.status,back.quantity], personal:[cold.data.profileMeta.personal,repeated.data.profileMeta.personal,repeated.data.profileMeta.wines],
      rating:after.vivino.rating,story:after.aiDeep, rounded:totalOf({appearance:1.05,nose:2.1,taste:2.1,finish:1.05,overall:0.75})}
  })
  assert.deepEqual(results,{empty:true,restored:['cellar',3],personal:[false,false,1],rating:4,story:null,rounded:7.1})
  assert.equal(analyses,2)
  console.log('Atomic wine save, inventory, personal advice cache, delayed replies and rounding OK')

  await open('/wine/trial')
  await button('Убрать из wishlist').click()
  await button('В wishlist').first().waitFor()
  const stock = await page.evaluate(async () => {
    const w=await window.__db.wines.get('trial')
    return [w.status,w.quantity,w.historyReason]
  })
  assert.deepEqual(stock,['history',0,'scanned'])
  await open('/wine/trial/taste')
  const save = button('Сохранить дегустацию')
  await save.waitFor()
  await page.getByText('7.0/10',{exact:true}).waitFor()
  await page.locator('input[type=file]').setInputFiles(file)
  await page.locator('img[src^="blob:"]').first().waitFor()
  await page.evaluate(()=>{
    const add = window.__db.photos.add.bind(window.__db.photos)
    window.__db.photos.add = async () => {
      window.__db.photos.add = add
      throw new DOMException('Test write failure','QuotaExceededError')
    }
  })
  const count = () => page.evaluate(()=>window.__db.tastings.where('wineId').equals('trial').count())
  await save.click()
  await page.getByText(/Не удалось сохранить дегустацию/).waitFor()
  assert.equal(await count(),0)
  await save.click()
  await page.waitForURL('**/#/wine/trial')
  assert.equal(await count(),1)
  assert.deepEqual(await page.evaluate(async()=>{
    const t = await window.__db.tastings.where('wineId').equals('trial').first()
    return [t.totalScore,t.scores.appearance,t.scores.finish]
  }),[7,1.05,1.05])
  const repeat = page.getByRole('region',{name:'Повторная покупка'})
  const answer = label => repeat.getByRole('button',{name:label,exact:true})
  await repeat.waitFor()
  await answer('Да').click()
  await repeat.locator('[aria-pressed=true]').waitFor()
  await button('Закрыть вопрос').click()
  const tastingId = await page.evaluate(async()=>{
    const t = await window.__db.tastings.where('wineId').equals('trial').first()
    await window.__db.tastings.update(t.id,{aerationPending:true})
    return t.id
  })
  await open('/tasting/'+tastingId)
  await page.waitForSelector('button[aria-pressed=true]')
  assert.equal(await answer('Да').getAttribute('aria-pressed'),'true')
  await answer('Не уверен').click()
  await repeat.getByRole('button',{name:'Не уверен',pressed:true}).waitFor()
  await answer('Не уверен').click()
  await repeat.locator('[aria-pressed=true]').waitFor({state:'hidden'})
  await answer('Нет').click()
  await repeat.getByRole('button',{name:'Нет',pressed:true}).waitFor()
  await button('Дописать сейчас').click()
  await button('Скорректировать итоговую оценку').click()
  await page.locator('input[type=range]').last().press('ArrowRight')
  await button('Готово').click()
  await page.getByText('7.1/10',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(async id=>{
    const t=await window.__db.tastings.get(id)
    return [t.scores.overall,t.scores.appearance,t.totalScore]
  },tastingId),[0.75,1.05,7.1])
  assert.deepEqual(await page.evaluate(async id=>{
    const t=await window.__db.tastings.get(id)
    return [t.wouldRepeat,t.changedFields]
  },tastingId),['no',['score.overall']])
  await open('/wine/trial/edit')
  await button('Сохранить').waitFor()
  await page.locator('input[type=file]').first().setInputFiles(file)
  await page.locator('img[src^="blob:"]').first().waitFor()
  await button('Сохранить').click()
  await page.waitForURL('**/#/wine/trial')
  assert.deepEqual(await page.evaluate(async()=>{
    const photos=await window.__db.photos.where('wineId').equals('trial').sortBy('order')
    return photos.map(x=>[x.kind,x.order,!!x.tastingId])
  }),[['label',0,false],['glass',99,true]])
  assert.equal(await page.evaluate(async()=>{
    const {drinkBottle} = await import('/wine-cellar/src/data/wines.js')
    await Promise.all([drinkBottle('cellar','t0'), drinkBottle('cellar','t0')])
    return (await window.__db.wines.get('cellar')).quantity
  }),2)
  console.log('Wishlist return, retry once, score, aeration, stock and independent glass photo OK')

  await open('/winery/stale')
  const refresh = button('Обновить профиль')
  await refresh.click()
  await page.waitForFunction(async()=> (await window.__db.wineries.get('stale')).infoStatus==='ready')
  await open('/winelist/menu')
  await page.getByText('No producer',{exact:false}).first().click()
  await button('Дегустирую').click()
  await save.click()
  await page.waitForURL(/#\/wine\/[^/]+$/)
  const {unlinked} = await page.evaluate(async()=> (await import('/wine-cellar/src/data/mapWines.js')).mapEntries())
  assert.ok(unlinked.some(w=>w.name==='No producer'))
  await open('/map')
  await button('Без точки · 3').click()
  await page.getByText('No producer',{exact:true}).click()
  await page.getByPlaceholder('Название производителя').fill('House at dinner')
  await button('Сохранить').click()
  await page.getByRole('heading',{name:'House at dinner'}).waitFor()
  assert.equal(await button('Оставить здесь').count(),0)
  await open('/winelist/menu')
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByText('Карта обновлена',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(async()=>{
    const scan=await window.__db.restaurantScans.get('menu')
    return scan.result.positions.map(p=>p.wineId??null)
  }),[null,'trial',null])
  for (const allow of [false,true]) {
    await open('/wine/trial/edit')
    await page.locator('img[src^="blob:"]').first().waitFor()
    await page.locator('input[type=file]').first().setInputFiles(file)
    const consent = page.getByRole('checkbox',{name:/Распознать адрес по контрэтикетке/})
    await consent.waitFor()
    await consent.setChecked(allow)
    await button('Сохранить').click()
    await page.waitForURL('**/#/wine/trial')
    if (allow) {
      const readAddress = () => page.evaluate(async () => (await window.__db.wines.get('trial')).productionAddress)
      for (let i=0;i<80 && !await readAddress();i++) await page.waitForTimeout(50)
      assert.equal(await readAddress(),'Via Test 1')
    } else assert.equal(await page.evaluate(async () => !!(await window.__db.wines.get('trial')).pendingBackLabel), false)
    assert.deepEqual(labels,allow ? [1] : [])
  }
  console.log('Late back label in edit form, opt-out and single image OK')
  assert.deepEqual(errors,[])
  console.log('Interrupted passport, restaurant tasting without a producer and menu vintages OK')
} finally {
  await browser?.close()
  await server.close()
}
