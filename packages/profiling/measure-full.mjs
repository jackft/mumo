import { chromium } from 'playwright'
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
await page.goto('http://localhost:3005', { waitUntil: 'networkidle' })
await page.waitForTimeout(2500)
await page.locator('button', { hasText: 'Raw' }).first().click()
await page.waitForTimeout(400)

const m = await page.evaluate(() => {
  const rect = (e) => e ? { h: Math.round(e.getBoundingClientRect().height), tag: e.tagName, cls: e.className } : null
  const pane = document.querySelector('.pane')
  const bars = pane ? [...pane.children].filter(c => c.tagName === 'DIV').map(c => rect(c)) : []
  return {
    header: rect(document.querySelector('header')),
    paneChildren: bars,
    videoWrap: rect(document.querySelector('.video-wrap')),
    canvas: rect(document.querySelector('.video-wrap canvas')),
    timeline: rect(document.querySelector('.timeline-wrap')),
    tables: rect(document.querySelector('.tables-wrap')),
    viewportH: window.innerHeight,
  }
})
console.log(JSON.stringify(m, null, 1))
await browser.close()
