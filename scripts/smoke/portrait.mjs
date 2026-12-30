import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Fresh profile. No requests to the production app, Worker or Disk.
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const base = 'http://127.0.0.1:4200/wine-cellar/'
const server = await createServer({server:{host:'127.0.0.1',port:4200,strictPort:true,hmr:false}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({channel:'msedge'})
  const page = await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:812}})
  const errors = [], chats = []
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(15000)
  await page.route('**/*',async r=>{
    const req = r.request()
    if (req.url().startsWith(base)) return r.continue()
    if (req.resourceType()==='script') return r.abort()
    const reply = json => r.fulfill({json,headers:{'access-control-allow-origin':'*'}})
    if (req.method()==='POST' && req.url().endsWith('/ai')) {
      const {kind,prompt} = req.postDataJSON()
      if (prompt.includes('Диалог в JSON')) {
        assert.equal(kind,'s4')
        chats.push(JSON.parse(prompt.split('Диалог в JSON').at(-1)))
        if (chats.length===1) return reply({ok:false,error:'daily_limit'})
        return reply({ok:true,data:{answer:'Ответ номер '+chats.length}})
      }
      if (prompt.includes('Записи в JSON')) {
        const items = JSON.parse(prompt.split('Записи в JSON').at(-1)).map(({index,fields})=>({
          index,signals:[{source:fields[0].source,trait:'balance',reaction:'like',quote:fields[0].text}],
        }))
        return reply({ok:true,data:{items}})
      }
    }
    return reply({ok:false,error:'offline'})
  })
  const shot = async name=>{if(process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/'+name+'.png'})}
  const button = name=>page.getByRole('button',{name,exact:true})
  const modal = page.getByRole('dialog',{name:'Сомелье'})
  const text = s=>modal.getByText(s,{exact:true}).first()
  const profile = async ()=>{
    await button('Мой вкус').click()
    await text('Наблюдение сомелье').waitFor()
  }
  await page.goto(base+'#/stats')
  await page.waitForFunction(()=>window.__db)
  await page.context().setOffline(true)
  await page.evaluate(async ()=>{
    const {prepareNotes} = await import('/wine-cellar/src/ai/tasteNotes.js')
    const db = window.__db
    const wines = [0,1,2,3,4].map(i=>({id:'wine'+i,name:'Вино '+i,year:2022,status:i===4?'cellar':'history',
      quantity:i===4?1:0,sweetness:'dry',color:i<2?'white':'red',sparkling:i<2}))
    const records = wines.slice(0,4).map((w,i)=>({id:'row'+i,wineId:w.id,
      date:'2026-0'+(i+1)+'-09',notesNow:'TestNote'+i,place:'PrivatePlace',totalScore:8+i/10,
      aromas:i<2?['Яблоко']:['Вишня'],taste:{acidity:i*25,tannins:20,sweetness:0,body:50},aromaIntensity:70,
      changedFields:['score.taste','acidity','tannins','sweetness','body','aromaIntensity']}))
    // У старой полной анкеты только три отличающихся от исходного значения шкалы.
    delete records[0].changedFields
    records[0].taste.balance = 70
    records[0].taste.body = 70
    records[0].scores = {nose:2}
    records[0].finishLength = 30
    records[3].notesNow = 'TestNote3, но простое'
    for (const [i,{t,stamp}] of (await prepareNotes(records)).entries()) {
      const traits = [['drinkability','balance'],['drinkability','balance'],['drinkability','food_pairing'],['drinkability','alcohol']][i]
      t.tasteAnalysis = {stamp,signals:traits.map(trait=>({source:'now',trait,reaction:trait==='alcohol'?'dislike':'like',start:0,length:9}))}
      if (i===3) t.tasteAnalysis.signals.push({source:'now',trait:'complexity',reaction:'like',start:0,length:9})
    }
    await db.transaction('rw',db.wines,db.tastings,db.meta,async ()=>{
      await db.tastings.clear()
      await db.wines.clear()
      await db.wines.bulkAdd(wines)
      await db.tastings.bulkAdd(records)
    })
  })
  await profile()
  await text('Питкость и баланс').waitFor()
  assert.equal(await modal.getByText('Сложность',{exact:true}).count(),0)
  await shot('portrait')
  await button('Посмотреть пример →').click()
  await modal.getByRole('article').getByRole('link').first().waitFor()
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await button('Посмотреть пример →').waitFor()
  assert.equal(await modal.getByRole('button',{name:'Мой вкус',exact:true}).getAttribute('aria-pressed'),'true')
  await text('Почему я так думаю').click()
  const proof = modal.locator('details').filter({has:page.getByText('Почему я так думаю',{exact:true})}).first()
  await proof.getByText('«TestNote0»').first().waitFor()
  await proof.getByText('Не совсем так? Уточнить').first().click()
  await button('Не учитывать').click()
  await button('Заметки и оценки').click()
  await text('Исключено из советов').waitFor()
  const advice = ()=>page.evaluate(async ()=>window.__data.buildGrapeExperience(await window.__db.wines.get('wine0')))
  assert.doesNotMatch(await advice(),/Лёгкость питья/)
  await text('Исключено из советов').click()
  const edit = modal.getByText('Изменить уточнение',{exact:true}).first()
  if (!await edit.locator('..').evaluate(el=>el.open)) await edit.click()
  await button('Нравится').click()
  await text('Исключено из советов').waitFor({state:'hidden'})
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await text('Питкость и баланс').waitFor()
  assert.match(await advice(),/уточнил лично · нравится · Лёгкость питья/)
  await button('История').click()
  await button('февраль').click()
  assert.equal(await button('февраль').getAttribute('aria-pressed'),'true')
  await shot('past')
  assert.equal(await modal.getByRole('region',{name:'Дегустации месяца'}).getByRole('link').count(),1)
  await modal.getByText('Ещё наблюдения',{exact:false}).click()
  await modal.getByRole('article').nth(1).waitFor()
  await button('март').click()
  await modal.getByText('Три разных вина',{exact:false}).first().waitFor()
  await modal.getByRole('button',{name:'Мой вкус',exact:true}).click()
  await button('График вкуса').click()
  const graph = page.getByRole('region',{name:'Графический портрет вкуса'})
  await graph.scrollIntoViewIfNeeded()
  assert.equal(await graph.getByRole('meter').count(),5)
  await graph.getByText('По старым анкетам · 3 из 5 значений').click()
  await graph.getByText('Раньше все шкалы начинались',{exact:false}).waitFor()
  assert.ok(await graph.getByText('3 вина · 70/100').count())
  assert.equal(await graph.getByRole('meter',{name:'Кислотность'}).getAttribute('aria-valuenow'),'38')
  await shot('chart')
  await graph.getByRole('combobox').selectOption({index:1})
  assert.notEqual(await graph.getByRole('meter',{name:'Кислотность'}).getAttribute('aria-valuenow'),'38')
  await page.setViewportSize({width:320,height:680})
  assert.ok(await modal.evaluate(e=>[e,...e.querySelectorAll('section,summary')].every(x=>x.scrollWidth<=x.clientWidth+1)))
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await button('Изучать').click()
  await shot('dark')
  assert.ok(await modal.evaluate(e=>[e,...e.querySelectorAll('button,section,summary')].every(x=>x.scrollWidth<=x.clientWidth+1)))
  await modal.getByRole('button',{name:/Моё задание/}).click()
  await button('Возьму задание').click()
  await text('Твоё задание').waitFor()
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await button('Чат').click()
  const question = page.getByLabel('Вопрос сомелье')
  await question.fill('Какие вина мне нравятся?')
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  assert.equal(await button('Изучать').getAttribute('aria-pressed'),'true')
  await button('Чат').click()
  assert.equal(await question.inputValue(),'Какие вина мне нравятся?')
  await button('Отправить').click()
  await modal.getByText('Без сети доступны',{exact:false}).waitFor()
  assert.equal(chats.length,0)
  await page.context().setOffline(false)
  await button('Отправить').click()
  await modal.getByText('На сегодня запросы закончились',{exact:false}).waitFor()
  await button('Отправить').click()
  await text('Ответ номер 2').waitFor()
  assert.doesNotMatch(JSON.stringify(chats),/TestNote|PrivatePlace|wine0|Вино 4|row0/)
  await page.reload()
  await page.waitForFunction(()=>window.__db)
  assert.equal(page.url(),base+'#/stats')
  await profile()
  await button('Изучать').click()
  await modal.getByRole('button',{name:/Моё задание/}).click()
  await text('Твоё задание').waitFor()
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await button('Чат').click()
  await text('Ответ номер 2').waitFor()
  await question.fill('Что откроем?')
  await page.getByLabel('Учесть вина в погребе').check()
  await button('Отправить').click()
  await text('Ответ номер 3').waitFor()
  assert.equal(chats[2].previous[0].answer,'Ответ номер 2')
  assert.equal(chats[2].cellar[0].name,'Вино 4')
  assert.equal(chats[2].cellar.length,1)
  await button('Закрыть профиль').click()
  await modal.waitFor({state:'hidden'})
  console.log('P24.3 portrait, quotes, corrections, chart, history, offline, dialog, limit, privacy and memory OK')
  await page.goto(base+'#/wine/wine2/taste')
  const field = page.getByPlaceholder('Ответить или оставить на следующий раз')
  await field.fill('Баланс мне нравится')
  await button('Сохранить дегустацию').click()
  await page.getByText('Сомелье · Устойчивое предпочтение',{exact:false}).click()
  await modal.getByText('Записано при разборе',{exact:false}).first().waitFor()
  assert.equal(await page.evaluate(async()=>!!await window.__db.meta.get('tasteLesson')),false)
  const saved = await page.evaluate(async()=>(await window.__db.tastings.toArray()).find(t=>t.aiQuestions?.[0]?.lesson))
  assert.equal(saved.tasteAnalysis.snapshot[0].n,3)
  await button('Изучать').click()
  await modal.getByRole('button',{name:/Моё задание/}).click()
  await text('Последнее выполненное задание →').waitFor()
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await modal.getByRole('button',{name:'Мой вкус',exact:true}).click()
  await button('Заметки и оценки').click()
  await page.evaluate(()=>window.__db.meta.put({key:'tasteNotesEnabled',value:false}))
  await modal.getByText('Анализ записей выключен.',{exact:false}).waitFor()
  await modal.getByRole('button',{name:'Назад',exact:true}).click()
  await button('Заметки и оценки').waitFor()
  assert.equal(await button('Чат').count(),0)
  assert.equal(await modal.getByText('«TestNote0»').count(),0)
  assert.deepEqual(errors,[])
  console.log('P24.3 lesson, saved answer, new evidence, notification and opt out OK')
} finally {
  await browser?.close()
  await server.close()
}
