import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const base='http://127.0.0.1:4202/wine-cellar/'
const server=await createServer({server:{host:'127.0.0.1',port:4202,strictPort:true,hmr:false}})
let browser
try {
  await server.listen()
  browser=await chromium.launch({channel:'msedge'})
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:720}})
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  await page.route('**/*',r=>r.request().url().startsWith(base) ? r.continue() : r.abort())
  const button=name=>page.getByRole('button',{name,exact:true})
  const modal=page.getByRole('dialog',{name:'Мой вкус'})
  const first=modal.getByRole('region',{name:'Сравнения вин'}).getByRole('article').first()
  const tasting=first.getByRole('link',{name:/Долина ветров/})
  const passport=first.getByRole('link',{name:/Паспорт/})
  const scroll=()=>modal.evaluate(x=>x.querySelector('header + div').scrollTop)
  const restored=async top=>{
    await modal.waitFor()
    await tasting.waitFor()
    assert.equal(await button('Открытия').getAttribute('aria-pressed'),'true')
    assert.ok(Math.abs(await scroll()-top)<3,'Утеряно место в сравнении')
    assert.equal(await page.evaluate(()=>document.body.style.overflow),'hidden')
  }
  await page.goto(base)
  await page.waitForFunction(()=>window.__db)
  await page.evaluate(async ()=>{
    const db=window.__db
    await db.transaction('rw',db.wines,db.tastings,db.wineries,db.meta,async ()=>{
      await db.tastings.clear()
      await db.wines.clear()
      await db.wineries.clear()
      await db.meta.put({key:'tasteNotesEnabled',value:false})
      await db.wineries.put({id:'north',name:'Северный склон',country:'Италия',region:'Сицилия'})
      await db.wines.bulkPut(['Горный сад','Долина ветров'].map((name,i)=>({
        id:'w'+i,name,year:2020+i,wineryId:'north',wineryName:'Северный склон',
        status:'cellar',color:'red',country:'Италия',region:'Сицилия',
        sweetness:'dry',sparkling:false,quantity:1,aiDeep:{vintage_note:'Тестовый урожай'}
      })))
      await db.tastings.bulkPut([0,1].map(i=>({
        wineId:'w'+i,id:'t'+i,date:'2025-0'+(i+1)+'-12',totalScore:i?8.3:8.1,
        aromas:['мёд','абрикос',i?'персик':'яблоко'],scores:{taste:2},finishLength:70,
        taste:{body:i?62:70,tannins:20+i*20,acidity:i?60:52,sweetness:20,balance:60},
        aromaIntensity:i?89:56
      })))
    })
  })
  await page.context().setOffline(true)
  const search=page.getByRole('searchbox')
  await search.fill('Долина')
  await button('Сомелье').click()
  await button('Открытия').click()
  await first.getByText('Два вина одного хозяйства').click()
  await first.getByText('Ароматы из дневника').click()
  await tasting.evaluate(e=>e.scrollIntoView({block:'center'}))
  const top=await scroll()
  assert.ok(top>0)
  await tasting.click()
  await page.waitForURL(/#\/tasting\/t1$/)
  await button('Назад').click()
  await restored(top)
  console.log('Кнопка «Назад» из дегустации вернула к паре')
  await first.getByText(/мёд, абрикос, персик/).waitFor()
  await passport.scrollIntoViewIfNeeded()
  const end=await scroll()
  await passport.click()
  await page.waitForURL(/#\/winery\/north$/)
  await button('Назад').waitFor()
  await page.goBack()
  await restored(end)
  await passport.click()
  await page.getByRole('link',{name:'2021',exact:true}).click()
  await page.waitForURL(/#\/wine\/w1$/)
  await button('Назад').click()
  await page.waitForURL(/#\/winery\/north$/)
  await button('Назад').click()
  await restored(end)
  console.log('Возврат из паспорта стрелкой и через историю OK')
  await first.getByText('Проверить себя').click()
  const quiz=modal.getByRole('region',{name:'Викторина'})
  await quiz.waitFor()
  await page.goBack()
  await tasting.waitFor()
  await first.getByText('Проверить себя').click()
  await quiz.waitFor()
  await page.keyboard.press('Escape')
  await tasting.waitFor()
  await page.goBack()
  await tasting.waitFor({state:'hidden'})
  await first.getByText('Два вина одного хозяйства').click()
  await tasting.waitFor()
  await first.getByText('Проверить себя').click()
  await quiz.waitFor()
  await button('Закрыть профиль').click()
  await modal.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>document.body.style.overflow),'')
  assert.equal(await search.inputValue(),'Долина')
  console.log('Викторина → открытая пара, закрытие профиля OK')

  await button('Сомелье').click()
  const group=modal.locator('details').filter({has:page.locator('a[href="#/wine/w0"]')}).last()
  await group.locator('summary').first().click()
  const wine=group.locator('a[href="#/wine/w0"]')
  await wine.click()
  await page.waitForURL(/#\/wine\/w0$/)
  await button('Назад').click()
  await wine.waitFor()
  await page.keyboard.press('Escape')
  await modal.waitFor({state:'hidden'})
  assert.equal(await search.inputValue(),'Долина')
  console.log('Портрет → вино → раскрытая группа, возврат к поиску OK')

  for (const route of ['stats','winelist']) {
    await page.goto(base+'#/'+route)
    await page.getByRole('button',{name:/Мой вкус/}).click()
    await button('История').click()
    const months=modal.getByRole('group',{name:'Месяц'}).getByRole('button')
    await months.first().click()
    await modal.getByText(/Дегустации месяца/).click()
    const january=modal.locator('details[open] a[href="#/tasting/t0"]').last()
    await january.click()
    await button('Назад').waitFor()
    await page.goBack()
    await january.waitFor()
    assert.equal(await months.first().getAttribute('aria-pressed'),'true')
    await page.goBack()
    await modal.waitFor({state:'hidden'})
    assert.equal(page.url(),base+'#/'+route)
  }
  console.log('Статистика и винная карта → выбранный месяц в истории OK')
  assert.deepEqual(errors,[])
} finally {
  await browser?.close()
  await server.close()
}
