import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const server = await preview({preview:{host:'127.0.0.1',port:4192,strictPort:true}})
const base='http://127.0.0.1:4192/wine-cellar/'
const profile = await mkdtemp(join(tmpdir(), 'pogreb-test-'))
const launch = () => chromium.launchPersistentContext(profile, {
  channel: 'msedge', headless: true, viewport: {width:390,height:844},
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
})
let ctx
try {
  ctx = await launch()

  const page=await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>{console.error(e.message);process.exitCode=1})
  await page.goto(base)
  await page.getByText('В погребе пусто',{exact:false}).first().waitFor()
  console.log('Empty cellar OK')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {timeout:30000})
  console.log('First page controlled without reload OK')
  await page.goto(base+'#/add')
  await page.getByPlaceholder('Barolo Bussia').fill('Test Codex 2026')
  await page.getByRole('button',{name:'В погреб',exact:true}).click()
  await page.waitForURL(/#\/wine\//)
  await page.reload()
  await page.getByText('Test Codex 2026').first().waitFor()
  console.log('Persisted OK')
  await page.goto(base+'#/settings/backup')
  await page.getByRole('heading',{name:'Бэкап',exact:true}).waitFor()
  console.log('Backup UI OK')
  await page.waitForFunction(async()=>(await navigator.serviceWorker.getRegistration())?.active?.state === 'activated', undefined, {timeout:30000})
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await ctx.setOffline(true)
  const fresh = await ctx.newPage()
  const navigation = await fresh.goto(base)
  if (!navigation?.fromServiceWorker()) throw Error('New tab missed service worker')
  await fresh.getByText('Test Codex 2026').first().waitFor({timeout:7500})
  console.log('New tab offline OK')
  const sommelier = fresh.getByRole('button',{name:'Сомелье',exact:true})
  const search = fresh.getByRole('searchbox')
  for (const [path,width] of [['/',320],['/wishlist',360],['/history',375],['/',390]]) {
    await fresh.setViewportSize({width,height:720})
    await fresh.goto(base+'#'+path)
    await fresh.getByText('офлайн',{exact:true}).waitFor()
    await search.fill('Codex')
    if (process.env.PROFILE_SCREENSHOTS) await fresh.screenshot({path:process.env.PROFILE_SCREENSHOTS+'/entry-'+width+'.png'})
    const header = fresh.locator('header').first()
    assert.ok(await header.evaluate(el=>el.scrollWidth<=el.clientWidth &&
      [...el.children].every(c=>Math.abs(c.offsetTop+c.offsetHeight/2-el.offsetHeight/2)<10)))
    await sommelier.click()
    const profileView = fresh.getByRole('dialog',{name:'Сомелье'})
    await profileView.getByText('Наблюдение сомелье',{exact:true}).waitFor()
    await profileView.getByRole('button',{name:'Закрыть профиль'}).click()
    await profileView.waitFor({state:'hidden'})
    assert.equal(fresh.url(),base+'#'+path)
    assert.equal(await search.inputValue(),'Codex')
  }
  console.log('Sommelier in all three headers offline, one tap, return to search OK')
  // При перезагрузке вложенной страницы исходный экран доступен без сети.
  await sommelier.click()
  const sheet = fresh.getByRole('dialog',{name:'Сомелье'})
  await sheet.getByRole('button',{name:'Изучать'}).click()
  await sheet.getByRole('button',{name:/Викторина/}).click()
  await sheet.getByText(/Вопросы появятся/).waitFor()
  const cached = await fresh.reload()
  assert.ok(cached?.fromServiceWorker())
  await sommelier.click()
  await sheet.getByRole('button',{name:'График вкуса'}).click()
  await sheet.getByText(/График появится/).waitFor()
  await sheet.getByRole('button',{name:'Назад'}).click()
  await sheet.getByRole('button',{name:'График вкуса'}).waitFor()
  await sheet.getByRole('button',{name:'Закрыть профиль'}).click()
  await sheet.waitFor({state:'hidden'})
  console.log('P24.5.1 offline reload in quiz, reopen profile, chart and return OK')
  await page.reload()
  await page.getByText('Для работы с Яндекс.Диском нужен интернет.').waitFor()
  if (await page.getByRole('button',{name:'Подключить Яндекс.Диск'}).isEnabled()) throw Error('OAuth enabled offline')
  console.log('Offline reload and backup controls OK')

  await ctx.close()
  await new Promise(resolve => server.httpServer.close(resolve))
  ctx = await launch()
  await ctx.setOffline(true)
  const reopened = await ctx.newPage()
  reopened.setDefaultTimeout(7500)
  const response = await reopened.goto(base)
  if (!response?.fromServiceWorker()) throw Error('Expected cached navigation from service worker')
  await reopened.getByText('Test Codex 2026').first().waitFor()
  await reopened.getByText('Test Codex 2026').first().click()
  await reopened.waitForURL(/#\/wine\//)
  await reopened.reload()
  await reopened.getByText('Test Codex 2026').first().waitFor()
  console.log('Cold start and wine card offline OK')
} finally {
  await ctx?.close()
  server.httpServer.close()
  await rm(profile, {recursive:true,force:true,maxRetries:3})
}
