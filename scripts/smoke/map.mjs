import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const server = await preview({ preview: { host: '127.0.0.1', port: 4194, strictPort: true } })
const base = 'http://127.0.0.1:4194/wine-cellar/'
let browser
try {
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage({serviceWorkers:'block', viewport:{width:375,height:812}})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  let photos = 0
  const queries = []
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const json = data => route.fulfill({ json:data, headers:{'access-control-allow-origin':'*'} })
    if (url.pathname.includes('/map-styles/')) return json({version:8,sources:{},layers:[{id:'bg',type:'background'}]})
    if (req.url().startsWith(base)) return route.continue()
    if (url.hostname === 'nominatim.openstreetmap.org') {
      const q = url.searchParams.get('q')
      queries.push(q)
      const address = {country_code:'it',state:'Piemonte'}
      const town = {name:'Test',type:'village',lat:'44',lon:'9',address}
      if (q.startsWith('Via')) return json([{lat:'45',lon:'8',display_name:'Via Test 7, Piemonte',type:'house',address}])
      return json([town,{type:'winery',name:'Test Estate',lat:'45',lon:'8',address}])
    }
    if (url.hostname === 'www.wikidata.org') {
      if (url.searchParams.get('action')==='wbsearchentities') return json({search:[{id:'Q1',label:'Red'}]})
      const claim = value => [{mainsnak:{datavalue:{value}}}]
      return json({entities:{Q1:{descriptions:{en:{value:'winery'}},claims:{
        P625:claim({latitude:45,longitude:8}),P18:claim('Test.jpg')}}}})
    }
    if (url.hostname === 'commons.wikimedia.org') return json({query:{pages:{1:{imageinfo:[{
      descriptionurl:'https://commons.wikimedia.org/wiki/File:Test.jpg',thumburl:'https://thumb.wikimedia.org/test.png',
      extmetadata:{Artist:{value:'Test author'},LicenseShortName:{value:'CC0'}}
    }]}}}})
    if (url.hostname === 'thumb.wikimedia.org') {
      photos++
      return route.fulfill({path:'public/icons/icon-192.png',contentType:'image/png',headers:{'access-control-allow-origin':'*'}})
    }
    if (url.pathname.endsWith('/ai')) return json({ok:false,error:'offline'})
    return route.abort()
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const open = path => page.goto(base + '#' + path)
  await open('/settings/backup')
  await page.getByText('Версия P24.4.2',{exact:true}).waitFor()
  await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const req = indexedDB.open('pogreb')
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction(['wines','wineries','tastings'],'readwrite')
    for (const [id,status,reason] of [['Red','cellar'],['Done','history','drunk'],['Seen','history','scanned'],
      ['List','history','winelist'],['Wish','wishlist'],['Tasted','history','scanned'],['Empty','cellar'],['Other','cellar']]) {
      const none = id === 'Empty'
      tx.objectStore('wineries').put({id,name:id,lat:none?null:45,lng:none?null:8,country:'Италия',
        geoStatus:none?'manual_needed':id==='Red'||id==='Other'?'approximate':'ok',geoAudit:{version:'P23.1'}})
      tx.objectStore('wines').put({id,name:'Sample '+id,wineryId:id,wineryName:id,status,historyReason:reason,quantity:1})
    }
    tx.objectStore('wines').put({id:'extra',name:'Sample Hidden',wineryId:'Red',status:'history',historyReason:'scanned'})
    tx.objectStore('tastings').put({id:'t1',wineId:'Tasted',totalScore:9})
    await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=fail})
    db.close()
  })
  const get = id => page.evaluate(async id=>{
    const db = await new Promise(resolve=>{
      const req=indexedDB.open('pogreb');req.onsuccess=()=>resolve(req.result)
    })
    const req=db.transaction('wineries').objectStore('wineries').getAll()
    const rows=await new Promise(resolve=>{req.onsuccess=()=>resolve(req.result)})
    db.close()
    return rows.find(w=>w.name===id)
  },id)
  await open('/map')
  await page.getByText('На карте · 4').waitFor()
  await button('Поиск').click()
  const input = page.getByRole('searchbox',{name:'Поиск по карте'})
  await input.fill('Sample')
  for (const id of ['Red','Done','Tasted','Empty','Other']) await page.getByText('Sample '+id,{exact:true}).waitFor()
  for (const id of ['Seen','Wish','List','Hidden']) assert.equal(await page.getByText('Sample '+id).count(),0)
  await page.getByText('Sample Red',{exact:true}).click()
  assert.equal(await button('Позже').count(),0)
  await button('Закрыть карточку').click()
  assert.equal((await get('Red')).geoStatus,'approximate')
  const pick = async name => {
    await button('Поиск').click()
    await input.fill(name)
    await page.getByText(name,{exact:true}).first().click()
  }
  await pick('Other')
  await button('Оставить здесь').click()
  await button('Оставить здесь').waitFor({state:'hidden'})
  assert.equal((await get('Other')).geoStatus,'manual')
  await button('Закрыть карточку').click()
  await button('Без точки · 1').click()
  await page.getByRole('heading',{name:'Empty',exact:true}).waitFor()
  assert.equal(await button('Оставить здесь').count(),0)
  await button('Ввести адрес').click()
  await page.getByLabel('Адрес винодельни').fill('Via Test 7')
  await button('Найти адрес').click()
  await button('Via Test 7, Piemonte').waitFor()
  assert.equal((await get('Empty')).lat,null)
  await button('Via Test 7, Piemonte').click()
  await page.getByText('На карте · 5').waitFor()
  assert.equal((await get('Empty')).geoStatus,'manual')
  await button('Закрыть карточку').click()
  await pick('Red')
  await page.getByText('Твои вина отсюда · 1').waitFor()
  assert.equal(await page.getByText(/Маршрут|О винодельне/).count(),0)
  assert.equal(photos,0)
  console.log('Map eligibility, search, defer, accept, missing point and address confirmation OK')
  await page.getByRole('link',{name:'Паспорт проекта'}).click()
  await page.getByText(/Test author/).waitFor()
  await page.waitForFunction(()=>document.querySelector('figure img')?.naturalWidth>0)
  await page.waitForFunction(async()=>!!(await (await caches.open('winery-photos-v1')).keys()).length)
  await page.reload()
  await page.getByText(/Test author/).waitFor()
  assert.equal(photos,1)
  console.log('Passport only, attribution and cache OK')
  await open('/add')
  await page.getByPlaceholder('Barolo Bussia').fill('Sample New')
  await page.getByPlaceholder('Aldo Conterno').fill('Test Estate')
  await page.getByPlaceholder('Пьемонт',{exact:true}).fill('Piemonte')
  await page.getByPlaceholder('Италия',{exact:true}).fill('Италия')
  await button('В погреб').click()
  for (let i=0;i<60 && !(await get('Test Estate'))?.geoSource;i++) await page.waitForTimeout(100)
  const result = await get('Test Estate')
  assert.equal(result?.lat,45)
  assert.equal(result.geoSource.verified,true)
  const wineUrl = page.url()
  await page.goto(wineUrl + '/edit')
  await page.getByPlaceholder('Aldo Conterno').fill('Different')
  await button('Сохранить').click()
  await page.getByText('Паспорт проекта · Different',{exact:true}).waitFor()
  assert.notEqual((await get('Different')).id,result.id)
  await open('/add')
  await page.getByPlaceholder('Barolo Bussia').fill('Offline sample')
  await page.getByPlaceholder('Aldo Conterno').fill('Test Estate')
  await page.getByPlaceholder('Пьемонт',{exact:true}).fill('Piemonte')
  await page.getByPlaceholder('Италия',{exact:true}).fill('Италия')
  await page.context().setOffline(true)
  await button('В погреб').click()
  await page.getByText('Паспорт проекта · Test Estate',{exact:true}).waitFor()
  assert.equal((await get('Test Estate')).geoStatus,'ok')
  await page.context().setOffline(false)
  console.log('Producer correction and reuse offline OK')
  assert.deepEqual(errors,[])
  assert.ok(!queries.some(q=>/Seen|Wish|List|Red|Other/.test(q)))
  console.log('Second result beats town, protected points unchanged OK')
} finally {
  await browser?.close()
  server.httpServer.close()
}
