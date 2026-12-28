import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const server = await preview({preview:{host:'127.0.0.1',port:4192,strictPort:true}})
const base='http://127.0.0.1:4192/wine-cellar/'
let browser
try {
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  const ctx=await browser.newContext({viewport:{width:390,height:844}})

  const page=await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>{console.error(e.message);process.exitCode=1})
  await page.goto(base)
  await page.getByText('В погребе пусто',{exact:false}).first().waitFor()
  console.log('Empty cellar OK')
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

  const reopened = await ctx.newPage()
  await reopened.goto(base)
  await reopened.getByText('Test Codex 2026').first().waitFor()
  await ctx.setOffline(true)
  const response = await reopened.reload()
  if (!response?.fromServiceWorker()) throw Error('Expected cached navigation from service worker')
  await reopened.getByText('Test Codex 2026').first().waitFor()
  console.log('Offline OK')
} finally {
  await browser?.close()
  server.httpServer.close()
}
