import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Vite dev exposes the same data modules to the isolated test page. No external traffic.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const base = 'http://127.0.0.1:4197/wine-cellar/'
const server = await createServer({ server: { host:'127.0.0.1', port:4197, strictPort:true, hmr:false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage({serviceWorkers:'block', colorScheme:'dark',hasTouch:true,viewport:{width:375,height:812}})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })

  let blocked = false
  let lookups = 0
  let styles = 0
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const json = data => route.fulfill({ json:data, headers:{'access-control-allow-origin':'*'} })
    if (url.pathname.includes('/map-styles/')) {
      styles++
      if (blocked) return route.abort()
      return json({version:8,sources:{},layers:[{id:'bg',type:'background',paint:{'background-color':'#304c43'}}]})
    }
    if (url.href.startsWith(base)) return route.continue()
    if (url.hostname === 'nominatim.openstreetmap.org') {
      lookups++
      return json([{type:'house',lat:'44',lon:'9',display_name:'Via Roma 9, Бельмонте, Италия',address:{country_code:'it'}}])
    }
    return route.abort()
  })
  const open = path => page.goto(base+'#'+path)
  const button = name => page.getByRole('button',{name,exact:true})
  const heading = name => page.getByRole('heading',{name,exact:true})
  const passport = page.getByRole('link',{name:'Паспорт проекта'})
  const search = page.getByRole('searchbox',{name:'Поиск по карте'})
  const snapshot = async name => {
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true)
    if (process.env.MAP_SCREENSHOTS) await page.screenshot({path:process.env.MAP_SCREENSHOTS+'/'+name+'.png'})
  }
  await open('/settings')
  await page.waitForFunction(()=>window.__db)
  assert.equal(await page.getByText('Диагностика карты').count(),0)
  await page.evaluate(async () => {
    const db = window.__db
    // Only the newly launched, disposable Edge context on 127.0.0.1.
    await db.transaction('rw',db.wines,db.wineries,db.tastings,db.meta,async () => {
      await db.wines.clear()
      await db.wineries.clear()
      await db.tastings.clear()
      await db.meta.bulkPut([{key:'mapMode',value:'simple'},{key:'mapRoute',value:'proxy'}])
      const places = [
        {id:'one',name:'Casa Lume',country:'Италия',region:'Тоскана',lat:43,lng:11,
          geoStatus:'approximate',geoAudit:{version:'P23.4'},geoSource:{locality:'Бельмонте',reason:'Известен только посёлок'}},
        {id:'two',name:'Clos du Lac',country:'Франция',region:'Бургундия',lat:47,lng:4,
          geoStatus:'ok',geoSource:{verified:true,aliases:['Кло дю Лак'],label:'Domaine du Lac'}},
        {id:'three',name:'Colle di Riva',country:'Италия',region:'Коста',lat:null,lng:null,
          geoStatus:'manual_needed',geoAudit:{version:'P23.4'}}
      ]
      await db.wineries.bulkPut(places)
      await db.wines.bulkPut(places.map((w,i) => ({id:'wine'+i,wineryId:w.id,wineryName:w.name,
        country:w.country,region:w.region,year:2021,name:['Lume Rosso','Blanc','Vento'][i],status:'cellar',quantity:1})))
      await db.tastings.put({id:'taste',wineId:'wine0',totalScore:8.2,date:new Date().toISOString()})
    })
  })
  await open('/map')
  const ready = () => page.waitForFunction(()=>window.__map?.loaded() && window.__map.getSource('wineries'))
  await ready()
  assert.equal(styles,1)
  await page.waitForFunction(()=>window.__map.queryRenderedFeatures({layers:['points']}).length === 2)
  const pin = await page.evaluate(()=>{
    const map=window.__map, rect=map.getCanvas().getBoundingClientRect()
    const {x,y}=map.project([11,43])
    return {x,y,width:rect.width,height:rect.height}
  })
  assert.equal(pin.width,375)
  assert.equal(pin.height,812)
  await page.touchscreen.tap(pin.x,pin.y)
  await heading('Casa Lume').waitFor()
  const touch = await page.context().newCDPSession(page)
  const swipe = (type,y) => touch.send('Input.dispatchTouchEvent',{
    type,touchPoints:y ? [{x:170,y}] : [],
  })
  await swipe('touchStart',498)
  await swipe('touchMove',560)
  await swipe('touchMove',715)
  await swipe('touchEnd')
  await passport.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(async () => (await window.__db.wineries.get('one')).geoStatus),'approximate')
  await page.getByText('На карте · 2').waitFor()
  assert.equal(await button('Все страны').count(),0)
  await button('Поиск').click()
  await search.fill('Кло дю Лак')
  await page.getByText('Clos du Lac',{exact:true}).waitFor()
  await search.fill('Тоскана')
  await page.getByText('Casa Lume',{exact:true}).waitFor()
  await search.fill('Италия')
  await page.getByText('Colle di Riva',{exact:true}).waitFor()
  assert.equal(lookups,0)
  await search.fill('')
  await button('Франция').click()
  await page.getByText('На карте · 1').waitFor()
  assert.equal(await page.getByText('Casa Lume',{exact:true}).count(),0)
  await button('Все').click()
  await snapshot('directory')
  await page.getByText('Casa Lume',{exact:true}).click()
  await button('Оставить здесь').waitFor()
  await page.waitForFunction(()=>!window.__map.isMoving())
  await snapshot('red')
  await button('Ввести адрес').click()
  const input = page.getByLabel('Адрес винодельни')
  assert.equal(await input.inputValue(),'Бельмонте, ')
  await input.pressSequentially('Via Roma 9')
  assert.equal(lookups,0)
  await input.press('Enter')
  const choice = button('Via Roma 9, Бельмонте, Италия')
  await choice.waitFor()
  await snapshot('address')
  await choice.click()
  await page.getByText(/Адрес выбран тобой/).waitFor()
  await button('Отменить изменение').click()
  await button('Оставить здесь').waitFor()
  await button('Оставить здесь').click()
  await page.getByText(/Оставлено тобой/).waitFor()
  await button('Закрыть карточку').click()
  await button('Поиск').click()
  await search.fill('Lume Rosso')
  await page.getByText('Casa Lume',{exact:true}).click()
  assert.equal(await button('Ввести адрес').count(),0)
  await button('Действия с точкой').click()
  await button('Изменить адрес').waitFor()
  await button('К карточке').click()
  await snapshot('green')
  const view = () => page.evaluate(()=>{
    const map=window.__map
    return [...map.getCenter().toArray(),map.getZoom()].map(n=>n.toFixed(4))
  })
  await page.evaluate(()=>{window.__map.jumpTo({center:[10,43.2],zoom:9})})
  const before = await view()
  await passport.click()
  await heading('Casa Lume').waitFor()
  assert.equal(await page.getByText(/Ввести адрес|Уточнить место|На карте виноделен|Изменить адрес/).count(),0)
  await button('Назад').click()
  await ready()
  await passport.waitFor()
  assert.deepEqual(await view(),before)
  await page.getByRole('link',{name:/Lume Rosso/}).click()
  await page.waitForURL('**/#/wine/wine0')
  await page.goBack()
  await ready()
  await passport.waitFor()
  assert.deepEqual(await view(),before)
  await button('Закрыть карточку').click()
  await page.context().setOffline(true)
  await page.getByText(/Без интернета/).waitFor()
  await page.setViewportSize({width:320,height:640})
  await snapshot('offline')
  await button('Поиск').click()
  await search.fill('Кло дю Лак')
  await page.getByText('Clos du Lac',{exact:true}).waitFor()
  await button('Закрыть поиск').click()
  await page.getByText('Casa Lume',{exact:true}).click()
  await passport.waitFor()
  await snapshot('compact')
  await button('Закрыть карточку').click()
  await page.context().setOffline(false)
  await ready()
  await open('/settings')
  blocked = true
  await open('/map')
  await button('Повторить').waitFor({timeout:20000})
  await page.getByText('Casa Lume',{exact:true}).waitFor()
  blocked = false
  await button('Повторить').click()
  await ready()
  await page.setViewportSize({width:1280,height:800})
  await page.emulateMedia({colorScheme:'light'})
  await button('Поиск').click()
  await page.getByText('Casa Lume',{exact:true}).click()
  await snapshot('wide')
  assert.deepEqual(errors,[])
  console.log('Search, filters, source details, address, undo, passport return, offline list, fallback and restart OK')
} finally {
  await browser?.close()
  await server.close()
}
