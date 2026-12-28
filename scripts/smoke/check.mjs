import { chromium } from 'playwright-core'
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
