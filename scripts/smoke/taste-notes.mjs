import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Vite dev exposes the same data modules to the isolated test page. No external traffic.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const base = 'http://127.0.0.1:4199/wine-cellar/'
const server = await createServer({ server: { host:'127.0.0.1', port:4199, strictPort:true, hmr:false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
  const context = await browser.newContext({serviceWorkers:'block', viewport:{width:375,height:812}})
  const page = await context.newPage()
  page.setDefaultTimeout(11000)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  const calls = [], opinions = []
  let mode = 'normal', release, started
  await page.context().route('**/*',async route=>{
    const req = route.request()
    const json = data => route.fulfill({ json:data,headers:{'access-control-allow-origin':'*'} })
    if (req.url().startsWith(base)) return route.continue()
    if (req.resourceType() === 'script') return route.abort()
    if (new URL(req.url()).pathname.endsWith('/ai') && req.method() === 'POST') {
      const body = req.postDataJSON()
      if (body.kind === 's4') {
        const marker = 'Записи в JSON\n'
        if (!body.prompt.includes(marker)) {
          opinions.push(body.prompt)
          return json({ok:true,data:{ai_score:7,verdict:'match'}})
        }
        const entries = JSON.parse(body.prompt.split(marker)[1])
        calls.push(entries)
        if (mode === 'limit') return json({ok:false,error:'daily_limit'})
        if (mode === 'slow') await new Promise(resolve=>{ release=resolve; started() })
        const items = entries.map(({index,fields}) => {
          const signals = []
          for (const {source,text} of fields) {
            if (text.includes('баланс')) signals.push({trait:'balance',reaction:'like',source,quote:text})
            if (text.includes('спирт')) signals.push({trait:'alcohol',reaction:'dislike',source,quote:text})
            if (text.includes('брак')) signals.push({trait:'balance',reaction:'like',source,quote:'вымысел'})
          }
          return {index,signals}
        })
        return json({ok:true,data:{items}})
      }
    }
    return json({ok:false,error:'offline'})
  })
  const open = async () => {
    await page.getByRole('button',{name:'Мой вкус',exact:true}).click()
    await page.getByRole('button',{name:'Заметки и оценки',exact:true}).click()
  }
  const section = page.getByRole('region',{name:'Из твоих записей'})
  const wait = text => section.getByText(text,{exact:false}).first().waitFor()
  const advice = () => page.evaluate(async ()=>
    (await import('/wine-cellar/src/ai/profile.js')).adviceProfile())
  const dbUpdate = (id,patch) => page.evaluate(([id,patch])=>window.__db.tastings.update(id,patch),[id,patch])
  const offline = flag => page.context().setOffline(flag)
  await page.goto(base+'#/stats')
  await page.waitForFunction(()=>window.__db)
  await offline(true)
  await page.evaluate(async () => {
    const db = window.__db
    const wines = Array.from({length:11},(_,i)=>({id:'wine-'+i,name:'Вино '+i,
      color:'white',sparkling:true,sweetness:'dry',grapes:[{name:'Тест'}],status:'history'}))
    const text = [
      {notesNow:'Нравится баланс'},
      {aiQuestions:[{question:'Что понравилось?',answer:'Идеальный баланс'}]},
      {aerationNotes:'Мешает спирт'},
      {notesNow:'Яблоко и груша'},
      {notesNow:'брак'},
      {notesNow:'Чувствую вишню',aiQuestions:[{question:'Private',answer:' '}]},
    ]
    await db.transaction('rw',db.wines,db.tastings,db.meta,async ()=>{
      await db.tastings.clear()
      await db.wines.clear()
      await db.wines.bulkAdd(wines)
      await db.tastings.bulkAdd(wines.map((w,i)=>({id:'t'+i,wineId:w.id,date:'2026-03-01',
        totalScore:8,aiOpinion:{comment:'Private'},place:'Private',...text[i]})))
    })
  })
  await open()
  await wait('Продолжу, когда появится интернет')
  const before = await advice()
  assert.equal(calls.length,0)
  await offline(false)
  await wait('5 из 6')
  await wait('Не все ответы ИИ удалось проверить')
  assert.deepEqual(calls.map(x=>x.length),[4,2])
  assert.doesNotMatch(JSON.stringify(calls),/Private|Вино |wine-|aiOpinion|totalScore|date/)
  assert.match(JSON.stringify(calls),/Что понравилось/)
  const after = await advice()
  assert.notEqual(after.meta.version,before.meta.version)
  assert.match(after.text,/Баланс · разных вин — 2/)
  assert.doesNotMatch(after.text,/Нравится баланс|идеальный|Что понравилось|спирт/i)
  assert.match(await page.evaluate(async () => window.__data.buildGrapeExperience(await window.__db.wines.get('wine-0'))),/Баланс · разных вин — 2/)
  await section.getByText('Баланс',{exact:true}).click()
  await wait('Идеальный баланс')
  assert.equal(await section.getByRole('link').count(),2)
  assert.equal(await section.getByRole('link').first().getAttribute('href'),'#/tasting/t0')
  await page.setViewportSize({width:320,height:680})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true)
  if (process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/notes.png'})
  await page.setViewportSize({width:375,height:812})
  await dbUpdate('t2',{wouldRepeat:'no',totalScore:6.5})
  await page.reload()
  await open()
  await wait('5 из 6')
  await page.waitForTimeout(2100)
  assert.equal(calls.length,2)
  assert.equal(await page.evaluate(async()=>JSON.stringify((await window.__db.tastings.get('t1')).tasteAnalysis).includes('баланс')),false)
  console.log('Backfill, offline, evidence, ungrounded reply, no extra sends, S3 and S5 OK')

  await offline(true)
  await dbUpdate('t0',{aerationNotes:'Теперь мешает спирт'})
  await wait('4 из 6')
  assert.doesNotMatch((await advice()).text,/Баланс · разных вин/)
  await page.evaluate(()=>window.__db.tastings.delete('t1'))
  await wait('3 из 5')
  mode='slow'
  const sent = new Promise(resolve=>{ started=resolve })
  await offline(false)
  await Promise.race([sent,page.waitForTimeout(8000)])
  assert.equal(calls.length,3)
  assert.equal(calls[2].length,1)
  await dbUpdate('t0',{notesNow:'Заменено',aerationNotes:'Всё ещё мешает спирт',wouldRepeat:'yes'})
  mode='normal'
  release()
  await wait('4 из 5')
  await wait('Заметный алкоголь')
  await wait('Мешало · 2 вина')
  assert.match((await advice()).text,/мешало · Заметный алкоголь/)
  const stored = await page.evaluate(()=>window.__db.tastings.get('t0'))
  assert.equal(stored.wouldRepeat,'yes')
  assert.equal(stored.tasteAnalysis.signals.length,1)
  assert.equal(calls.length,4)
  await dbUpdate('t4',{notesNow:'Яблоко'})
  await wait('5 из 5')
  assert.equal(calls.length,5)
  // Two open copies must not send the same record twice.
  const second = await page.context().newPage()
  second.on('pageerror', e => errors.push(e.message))
  await second.goto(base+'#/stats')
  await second.waitForFunction(()=>window.__db)
  await dbUpdate('t8',{notesNow:'Третий баланс'})
  await page.waitForFunction(async()=>!!(await window.__db.tastings.get('t8')).tasteAnalysis)
  await second.close()
  await page.bringToFront()
  await wait('6 из 6')
  assert.equal(calls.length,6)
  console.log('Editing, removal, aeration, stale reply and unrelated fields OK')

  await section.getByText('Как ИИ читает заметки').click()
  const toggle = section.getByRole('checkbox')
  await toggle.uncheck()
  await wait('Анализ записей выключен')
  assert.doesNotMatch((await advice()).text,/Заметный алкоголь/)
  await dbUpdate('t7',{notesNow:'Private text',aiQuestions:[{question:'Private',answer:'Private'}]})
  await page.evaluate(async()=>{
    const db=window.__db
    window.__data.fireScoreOpinion(await db.wines.get('wine-7'),await db.tastings.get('t7'))
  })
  await page.waitForFunction(async()=>!!(await window.__db.tastings.get('t7')).aiOpinion?.score)
  assert.equal(opinions.length,1)
  assert.doesNotMatch(opinions[0],/Private/)
  await page.waitForTimeout(1800)
  assert.equal(calls.length,6)
  mode='limit'
  await toggle.check()
  await wait('Разбор отложен')
  assert.equal(calls.length,7)
  await page.reload()
  await open()
  await wait('Разбор отложен')
  await page.waitForTimeout(1800)
  assert.equal(calls.length,7)
  assert.deepEqual(errors,[])
  console.log('Opt out and back in, redacted S4, persistent limit after reload OK')

  // Изолированный профиль. Старые отпечатки (v1), 18 с текстом и 6 без.
  await offline(true)
  mode = 'normal'
  calls.length = 0
  await page.evaluate(async () => {
    const db = window.__db
    const { noteFields } = await import('/wine-cellar/src/ai/tasteNotes.js')
    const wines = Array.from({length:24},(_,i)=>({id:'b'+i,name:'Демо '+i,
      color:i%2?'red':'white',sweetness:'dry',grapes:[{name:'Рислинг'}],status:'history'}))
    const records = await Promise.all(wines.map(async (w,i) => {
      const t = {id:'review'+i,wineId:w.id,totalScore:8,date:'2026-03-01'}
      if (i>=18) return t
      if (i===6) t.aiQuestions = [{question:'Терпкость и свежесть?',answer:'Да, мне нравится'}]
      else t.notesNow = i<4?'Питкое и гастрономичное':i===4?'Люблю Рислинг':i===5?'Хороший баланс':'Груша'
      const input = new TextEncoder().encode(JSON.stringify([1,noteFields(t)]))
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',input))
      const stamp = Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')
      t.tasteAnalysis = {stamp,signals:[]}
      return t
    }))
    await db.transaction('rw',db.tastings,db.wines,db.meta,async ()=>{
      await db.meta.put({key:'tasteNotesWindow',day:new Date().toISOString().slice(0,10),used:5})
      await db.wines.clear()
      await db.tastings.clear()
      await db.wines.bulkAdd(wines)
      await db.tastings.bulkAdd(records)
    })
  })
  await wait('0 из 18')
  await wait('предыдущий разбор')
  assert.equal(calls.length,0)
  await offline(false)
  await section.getByText('18 из 18',{exact:false}).waitFor({timeout:26000})
  assert.deepEqual(calls.map(x=>x.length),[4,4,4,4,2])
  await wait('Общие предпочтения')
  await wait('Устойчивое предпочтение')
  await wait('Прямой ответ о сорте')
  await wait('Наблюдение')
  await wait('Предположение')
  const complete = await advice()
  assert.match(complete.text,/Гастрономичность · разных вин — 4/)
  assert.match(complete.text,/Сорт · Рислинг/)
  assert.doesNotMatch(complete.text,/Мне нравится|Питкое и гастрономичное|Люблю Рислинг|Терпкость и свежесть/)
  assert.equal(await page.evaluate(async()=> {
    const p = await import('/wine-cellar/src/ai/profile.js')
    const {notes} = (await p.readProfile()).data
    return notes.patterns.some(g => g.label === 'Танинная терпкость и свежесть' && g.like===1)
  }),true)
  if (process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/upgrade.png'})
  await page.reload()
  await open()
  await wait('18 из 18')
  await page.waitForTimeout(2100)
  assert.equal(calls.length,5)
  assert.deepEqual(errors,[])
  console.log('P24.2.1 offline v1, refresh 18/18 once, general and style tiers, grapes, short answers OK')
} finally {
  await browser?.close()
  await server.close()
}
