import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

// Vite dev exposes the same data modules to the isolated test page. No external traffic.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const base = 'http://127.0.0.1:4196/wine-cellar/'
const server = await createServer({ server: { host:'127.0.0.1', port:4196, strictPort:true, hmr:false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage({serviceWorkers:'block', viewport:{width:375,height:812}})
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === base + 'blank') return route.fulfill({ contentType:'text/html', body:'<body>test</body>' })
    return url.startsWith(base) ? route.continue() : route.abort()
  })
  await page.goto(base + 'blank')
  await page.evaluate(async () => {
    const {db} = await import('/wine-cellar/src/db.js')
    const {saveWineWithPhotos, moveTo, updateWine, drinkBottle} = await import('/wine-cellar/src/data/wines.js')
    const {addTasting} = await import('/wine-cellar/src/data/tastings.js')
    const {getPassport, winesOfProject} = await import('/wine-cellar/src/data/winerySites.js')
    const {backfillGeocode, undoLocation} = await import('/wine-cellar/src/data/wineries.js')
    const {mapEntries} = await import('/wine-cellar/src/data/mapWines.js')
    const {evaluate, searchEvidence, searchAddress} = await import('/wine-cellar/src/api/geocode.js')
    const check = (v, msg) => { if (!v) throw new Error(msg) }
    const until = async (test, msg) => {
      for (let i=0;i<220;i++) {
        if (await test()) return
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw new Error(msg)
    }
    const read = id => db.wines.get(id)
    const site = async id => db.wineries.get((await read(id)).wineryId)
    const fixture = {name:'Private wine', notes:'Private notes', wineryName:'Villa Lume', country:'Italy',region:'Тоскана'}
    const addr = {country_code:'it',state:'Tuscany',road:'Via Test',house_number:'1'}
    const row = {name:fixture.wineryName, type:'winery', lat:43, lng:11, lon:11, address:addr,
      namedetails:{'name:ru':'Вилла Люме'},osm_id:123,osm_type:'way'}
    const producer = {...fixture,name:row.name}
    for (const type of ['hotel','restaurant','office','shop','vineyard','region','river','residential','park','cafe','warehouse']) {
      check(!evaluate(producer,[{...row,type}],row.name,'name'),'unsafe '+type)
    }
    check(evaluate(producer,[{...row,address:{...addr,postcode:'50112'}}],
      'Via Test 1, 50111','address')?.geoStatus !== 'ok','postcode conflict')
    check(!evaluate(producer,[row,{...row,lat:44}],row.name,'name'),'two plausible sites')
    check(!evaluate(producer,[{...row,address:{...addr,country_code:'fr'}}],row.name,'name'),'foreign site')
    check(evaluate(producer,[row],'Via Test 1','bottling')?.geoStatus === 'approximate','bottling green')
    const village = evaluate(producer,[{...row,type:'town',name:'Ponte'}],'Ponte, Italy','hint')
    check(village?.geoSource.reason && village.geoStatus === 'approximate','missing reason')
    const bottling = { ...fixture,bottlingAddress:'Via Test 1',geoLabel:{bottler:'Other'} }
    check(!searchEvidence([bottling]).bottling.length,'third-party bottler')
    const labels = [], queries = [], prompts = []
    let online = false, release, delay = false, returnPoint, outages = 0
    Object.defineProperty(navigator,'onLine',{get:()=>online})
    window.fetch = async (url, opts) => {
      if (String(url).endsWith('/geocoder.txt')) return new Response('https://geo.test/search')
      if (opts?.body) {
        const body = JSON.parse(opts.body)
        prompts.push(body.prompt)
        if (body.kind === 's1') {
          labels.push(body.images)
          if (delay) await new Promise(resolve => { release = resolve })
          return Response.json({ok:true,data:{status:'ok', winery:'Villa Lume', brand:'Sun',bottler:'Other',
            production_address:'Via Test 1',bottling_address:'Via Shop 8',lat:99,lon:99}})
        }
        return Response.json({ok:true,data:{known:false}})
      }
      const q = new URL(url).searchParams.get('q')
      queries.push(q)
      if (q.startsWith('Delayed')) {
        await new Promise(resolve => { returnPoint = resolve })
        return Response.json([{...row,name:'Delayed'}])
      }
      if (q.startsWith('Outage')) {
        if (++outages === 1) throw new TypeError('network')
        return Response.json([{...row,name:'Outage'}])
      }
      if (q === 'Via Test 1') return Response.json([row])
      if (q === 'Via Test 2') return Response.json([{...row,lat:44,osm_id:456,address:{...addr,house_number:'2'}}])
      return Response.json([])
    }
    const photo = s => ({blob:new Blob([s],{type:'image/jpeg'})})
    const front = photo('front'), back = photo('back')
    const save = (id, patch={}, photos=[], job=null) =>
      saveWineWithPhotos(null,{id,...fixture,...patch},photos,[],job)
    await save('a',{wineryName:'',status:'wishlist'},[front,back],back)
    await save('scan',{source:'scan',status:'history',historyReason:'scanned'},[front,back])
    await save('list',{source:'winelist',status:'history',historyReason:'winelist',wineryName:'Menu'})
    await db.photos.add({id:'old',wineId:'list',kind:'back_label',blob:back.blob})
    online = true
    await backfillGeocode()
    check(!labels.length && !queries.length && !prompts.length,'ineligible upload')
    online = false
    await moveTo('a','cellar')
    check((await read('a')).pendingBackLabel && !labels.length,'offline pending')
    online = true
    await Promise.all([backfillGeocode(), backfillGeocode()])
    const a = await read('a')
    const first = await site('a')
    check(labels.length === 1 && labels[0].length === 1 && atob(labels[0][0]) === 'back','one new back only')
    check(a.wineryName === row.name && a.geoLabel.brand === 'Sun' && a.productionAddress === 'Via Test 1' &&
      a.bottlingAddress === 'Via Shop 8' && a.notes === fixture.notes,'label roles')
    check(first.geoStatus === 'ok' && first.lat === 43 && first.geoSource.osmId === 123,'verified place')
    check(queries.length === 1 && queries[0] === 'Via Test 1','unexpected query')
    online = false
    await save('alias',{wineryName:'Вилла Люме',country:'Италия'})
    check((await read('alias')).wineryId === first.id,'offline alias')
    await drinkBottle('alias')
    check((await read('alias')).historyReason === 'drunk','drunk')
    online = true
    await save('b',{productionAddress:'Via Test 2'})
    await until(async () => (await site('b'))?.geoStatus === 'ok','second site')
    const second = await site('b')
    check(second.id !== first.id && second.lat === 44 && (await site('a')).lat === 43,'separate places')
    check((await getPassport(second.id)).id === first.id && (await winesOfProject(first.id)).length >= 3,'shared passport')
    await updateWine('alias',{productionAddress:'Via Test 2'})
    check((await read('alias')).wineryId === second.id && (await site('a')).lat === 43,'late site evidence')
    await save('ambiguous')
    check(!(await read('ambiguous')).wineryId && (await read('ambiguous')).geoAmbiguous,'ambiguous auto-link')
    await updateWine('ambiguous',{productionAddress:'Via Test 2'})
    check((await read('ambiguous')).wineryId === second.id,'address disambiguation')
    await addTasting('scan',{notesNow:'Private tasting'},photo('glass').blob)
    await until(async () => (await read('scan')).geoAmbiguous,'tasting')
    check((await mapEntries()).unlinked.some(w => w.id === 'scan'),'unplaced tasting missing')
    await backfillGeocode()
    check(labels.length === 1 && queries.length === 2,'re-read old or tasting photo')
    await undoLocation(await site('b'))
    await backfillGeocode()
    check((await site('b')).lat == null && queries.length === 2,'undo ignored')
    await save('late',{wineryName:''},[front,back])
    const oldPhotos = await db.photos.where('wineId').equals('late').sortBy('order')
    const existing = oldPhotos.map(p => ({id:p.id,existing:true}))
    const newer = photo('late')
    delay = true
    await saveWineWithPhotos('late',{},[existing[0],newer],[existing[1].id],newer)
    await until(()=>release,'label request not started')
    const pending = (await read('late')).pendingBackLabel
    await saveWineWithPhotos('late',{},[existing[0]],[pending])
    release()
    await navigator.locks.request('pogreb-label-late',()=>{})
    check(!(await read('late')).productionAddress && !(await read('late')).pendingBackLabel,'stale photo')
    await updateWine('list',{wineryName:'Other'})
    await moveTo('list','history')
    await until(async () => (await site('list'))?.geoVersion === 4,'drunk geocode')
    const count = queries.length, asks = prompts.length
    await backfillGeocode()
    await searchAddress('Via Test 1','Italy')
    check(queries.length === count && prompts.length === asks && labels.length === 2,'duplicate lookup')
    check(![...queries,...prompts].some(q => /Private|Via Shop/.test(q)),'private details')
    check((await site('a')).lat === 43,'original shifted')
    await save('delayed',{wineryName:'Delayed'})
    await until(()=>returnPoint,'slow lookup')
    const slow = await site('delayed')
    const {confirmLocation} = await import('/wine-cellar/src/data/wineries.js')
    await confirmLocation(slow,{...row,lat:40,lng:8})
    returnPoint()
    await save('outage',{wineryName:'Outage'})
    await until(async () => (await site('outage')).needsGeocode,'transient failure not queued')
    await backfillGeocode()
    check(outages === 2 && (await site('outage')).lat === 43,'retry lost')
    check((await site('delayed')).lat === 40 && (await site('delayed')).geoStatus === 'manual','late geocoder overwrote user')
  })
  console.log('Offline and deferred labels, eligibility, stale replies, aliases, separate sites, reasons, undo and privacy OK')
} finally {
  await browser?.close()
  await server.close()
}
