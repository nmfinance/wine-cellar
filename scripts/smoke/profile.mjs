import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Vite dev exposes the same data modules to the isolated test page. No external traffic.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const base = 'http://127.0.0.1:4198/wine-cellar/'
const server = await createServer({ server: { host:'127.0.0.1', port:4198, strictPort:true, hmr:false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage({serviceWorkers:'block', viewport:{width:375,height:812}})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  const prompts = []
  await page.route('**/*', async route => {
    const req = route.request()
    const json = data => route.fulfill({ json:data, headers:{'access-control-allow-origin':'*'} })
    if (req.url().startsWith(base)) return route.continue()
    if (req.resourceType() === 'script') return route.abort()
    if (new URL(req.url()).pathname.endsWith('/ai') && req.method() === 'POST') {
      const body = req.postDataJSON()
      if (body.kind === 's5') {
        prompts.push(body.prompt)
        return json({ok:true,data:{positions:[],sommelier_note:'Sample advice'}})
      }
    }
    return json({ok:false,error:'offline'})
  })
  const open = path => page.goto(base+'#'+path)
  const button = name => page.getByRole('button',{name,exact:true})
  const profile = async () => {
    await button('Мой вкус').click()
    await button('Заметки и оценки').click()
  }
  const checkWidth = async () => assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth &&
    [...document.querySelectorAll('summary')].every(el => el.scrollWidth <= el.clientWidth+1)),true)
  await open('/stats')
  await page.waitForFunction(()=>window.__db)
  await page.evaluate(async () => {
    const db = window.__db
    await db.transaction('rw',db.wines,db.tastings,async()=>{
      await db.tastings.clear()
      await db.wines.clear()
    })
  })
  await profile()
  await page.getByText('Для персональных советов в меню оценено 0 из 10', {exact:false}).waitFor()
  await button('Закрыть профиль').click()
  await page.getByRole('dialog',{name:'Сомелье'}).waitFor({state:'hidden'})
  await page.evaluate(async () => {
    const db = window.__db
    const wines = Array.from({length:10},(_,i)=>({
      id:'test-wine-'+i,name:'PrivateSentinel '+i,color:i<7?'white':'red',sparkling:i<7,sweetness:'dry',
      status:'history',year:2019,grapes:i<7?[{name:'Шардоне'},{name:i===0?'Пино Неро':i<4?'Pinot Noir':'Мерло'}]:[],
    }))
    await db.wines.bulkAdd(wines)
    await db.tastings.bulkAdd(wines.map(({id},i)=>({
      id:'record-'+i,wineId:id,date:'2026-01-01',place:'PrivateSentinel',notesNow:'PrivateSentinel',aerationNotes:'PrivateSentinel',
      aiQuestions:[{answer:'PrivateSentinel'}],totalScore:i<4?8.5:i<7?6.5:7,
    })))
  })
  const advice = () => page.evaluate(async () => {
    const {analyzeWineList} = await import('/wine-cellar/src/api/ai.js')
    const result = await analyzeWineList([new Blob(['test'],{type:'image/png'})])
    if (!result.ok) throw Error(result.error)
    await window.__db.restaurantScans.put({id:'menu',date:new Date().toISOString(),photoIds:[],result:result.data})
    return result.data.profileMeta
  })
  const initial = await advice()
  assert.equal(initial.personal,true)
  assert.equal(initial.wines,10)
  assert.deepEqual(await advice(),initial)
  assert.equal(prompts.length,1)
  assert.match(prompts[0],/Купажи · Пино Нуар/)
  await open('/winelist/menu')
  await page.getByText('Оценено разных вин на момент совета — 10').waitFor()
  await page.context().setOffline(true)
  await page.evaluate(async()=>{
    const {saveRepeatAnswer} = await import('/wine-cellar/src/data/tastings.js')
    await saveRepeatAnswer(await window.__db.tastings.get('record-0'),'yes')
  })
  await page.getByText('Сохранённый совет. Текущий профиль в нём не учтён.').waitFor()
  await open('/stats')
  await profile()
  const pattern = page.locator('details').filter({has:page.getByText('Купажи · Пино Нуар',{exact:true})}).first()
  await pattern.getByText('4 вина · в среднем 8,50').waitFor()
  await page.getByText('Да · 1',{exact:true}).waitFor()
  await checkWidth()
  if (process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/profile.png'})
  await pattern.locator('summary').first().click()
  assert.equal(await pattern.getByRole('link').count(),7)
  assert.equal(await pattern.getByRole('link').first().getAttribute('href'),'#/wine/test-wine-0')
  await page.setViewportSize({width:320,height:640})
  await checkWidth()
  if (process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/small.png'})
  await page.context().setOffline(false)
  const updated = await advice()
  assert.notEqual(updated.version,initial.version)
  assert.equal(prompts.length,2)
  assert.match(prompts[1],/да 1, нет 0/)
  await page.evaluate(()=>window.__db.tastings.update('record-0',{totalScore:7}))
  await pattern.getByText('4 вина · в среднем 8,13').waitFor()
  await page.evaluate(()=>window.__db.tastings.delete('record-4'))
  await page.getByText('Для персональных советов в меню оценено 9 из 10',{exact:false}).waitFor()
  assert.equal(await pattern.count(),0)
  assert.equal((await advice()).personal,false)
  assert.equal(prompts.length,3)
  assert.doesNotMatch(prompts[2],/Купажи · Пино Нуар/)
  for (const prompt of prompts) assert.doesNotMatch(prompt,/PrivateSentinel|test-wine-|record-/)
  assert.deepEqual(errors,[])
  console.log('P24.1 profile, offline answer, comparison links, edit/delete, S5 cache and privacy OK')
} finally {
  await browser?.close()
  await server.close()
}
