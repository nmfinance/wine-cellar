import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Синтетическая коллекция в новом профиле. Закрыты все внешние запросы.
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const base='http://127.0.0.1:4201/wine-cellar/'
const server=await createServer({server:{host:'127.0.0.1',port:4201,strictPort:true,hmr:false}})
let browser
try {
  await server.listen()
  browser=await chromium.launch({channel:'msedge'})
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:812}})
  const errors=[], posts=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(15000)
  await page.route('**/*',r=>{
    if(r.request().url().startsWith(base)) return r.continue()
    if(r.request().method()==='POST') posts.push(r.request().resourceType())
    return r.abort()
  })
  const shot=async name=>{
    if(process.env.PROFILE_SCREENSHOTS) await page.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/'+name+'.png'})
  }
  const button=name=>page.getByRole('button',{name,exact:true})
  const preview=page.getByRole('button',{name:/Открытие сомелье/})
  const modal=page.getByRole('dialog',{name:'Мой вкус'})
  const list=modal.getByRole('region',{name:'Сравнения вин'})
  const first=list.getByRole('article').first()
  await page.goto(base)
  await page.waitForFunction(()=>window.__db)
  await page.evaluate(async ()=>{
    const db=window.__db
    await db.transaction('rw',db.wines,db.tastings,db.wineries,db.meta,async ()=>{
      await db.tastings.clear()
      await db.wines.clear()
      await db.wineries.clear()
      await db.meta.put({key:'tasteNotesEnabled',value:false})
      await db.wineries.bulkPut([{id:'north',name:'Северный склон',country:'Италия',region:'Сицилия'},
        {id:'south',name:'Южный склон',country:'Армения',region:'Армавир'}])
      await db.wines.bulkPut(['Янтарное','Долина ветров','Склон'].map((name,i)=>({
        id:'w'+i,name,year:2020+i,wineryId:i?'north':'south',wineryName:i?'Северный склон':'Южный склон',
        status:'history',color:i===2?'red':'orange',country:i?'Италия':'Армения',region:i?'Сицилия':'Армавир',
        sweetness:'dry',sparkling:false,quantity:0,aiDeep:{}
      })))
    })
  })
  await page.context().setOffline(true)
  await button('Сомелье').click()
  await button('Открытия').click()
  await modal.getByText('Жду пару для сравнения').waitFor()
  assert.equal(await preview.count(),0)
  await page.evaluate(async ()=>{
    const sample=[0,1].map(i=>({
      wineId:'w'+i,id:'t'+i,date:'2025-03-0'+(i+1),totalScore:i?8.3:8.1,
      aromas:['мёд','абрикос',i?'персик':'яблоко'],scores:{taste:2},finishLength:70,
      taste:{body:i?62:70,tannins:20+i*20,acidity:i?60:52,sweetness:20,balance:60},
      aromaIntensity:i?89:56,notesNow:'Hidden note'
    }))
    await window.__db.tastings.bulkPut(sample)
  })
  await first.getByText('Два оранжевых из разных стран').waitFor()
  assert.equal(await first.getByRole('link').count(),4)
  assert.equal(await first.getByText('Тело').count(),0)
  assert.equal(await first.getByText('89').count(),1)
  assert.equal(await first.getByText('56').count(),1)
  assert.equal(await list.getByText('Hidden note').count(),0)
  await shot('openings')
  await first.getByText('Проверить себя').click()
  const prompt=await first.getByText(/В какой из двух записей/).textContent()
  const options=['Долина ветров 2021','Янтарное 2020']
  const correct=prompt.includes('персик')?0:1
  await button(options[1-correct]).click()
  await first.getByText('По твоим записям — '+options[correct]+'.').waitFor()
  await button(options[correct]).click()
  await first.getByText('Верно! '+options[correct]+'.').waitFor()
  await button('Ещё вопрос →').click()
  await first.getByText('Вопрос 2 из 4').waitFor()
  const producer=await first.getByText(/связано с хозяйством/).textContent()
  const label=options[producer.includes('Северный склон')?0:1]
  await button(label).click()
  await first.getByText('Верно! '+label+'.').waitFor()
  await first.getByText('Ароматы из дневника').click()
  await first.getByText(/мёд, абрикос, персик/).waitFor()
  await page.setViewportSize({width:320,height:680})
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await shot('quiz')
  assert.ok(await modal.evaluate(e=>[e,...e.querySelectorAll('article,button,section,summary')].every(x=>x.scrollWidth<=x.clientWidth+1)))
  await button('История').click()
  await button('Портрет').click()
  await preview.click()
  await first.getByText('89').waitFor()
  assert.equal(await button('Открытия').getAttribute('aria-pressed'),'true')
  await page.evaluate(async ()=>window.__db.tastings.update('t1',{totalScore:6.1}))
  await first.getByText('Похожие ароматы, разные оценки').waitFor()
  await page.evaluate(async ()=>window.__db.tastings.delete('t0'))
  await modal.getByText('Жду пару для сравнения').waitFor()
  await button('Закрыть профиль').click()
  assert.deepEqual(posts,[])
  console.log('P24.4.1 old entries, opt out, quiz, graph, filters, edits, deletion and offline OK')

  await page.goto(base+'#/wine/w2/taste')
  await page.locator('input[type=range][step="0.05"]').last().press('ArrowRight')
  await button('Сохранить дегустацию').click()
  await button('Пропустить вопрос').click()
  assert.equal(await page.evaluate(async()=>(await window.__db.wines.get('w2')).wineryId),'north')
  await preview.click()
  await first.getByText('Два вина одного хозяйства').waitFor()
  assert.equal(await first.getByRole('link',{name:/Паспорт/}).count(),1)
  assert.equal(await first.getByRole('link',{name:/Паспорт/}).getAttribute('href'),'#/winery/north')
  assert.equal(await first.getByRole('link',{name:/Долина ветров/}).getAttribute('href'),'#/tasting/t1')
  assert.equal(await list.getByRole('article').count(),1)
  await button('Закрыть профиль').click()
  await page.context().setOffline(false)
  await page.goto(base)
  await page.reload()
  await button('Сомелье').click()
  await button('Открытия').click()
  await first.getByText('Два вина одного хозяйства').waitFor()
  await first.getByRole('link',{name:/Долина ветров/}).click()
  await page.waitForURL(/#\/tasting\/t1$/)
  assert.deepEqual(errors,[])
  console.log('P24.4.1 one discovery after saving, dismissal, reload and tasting links OK')
} finally {
  await browser?.close()
  await server.close()
}
