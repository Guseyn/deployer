// node renderWords.mjs <path to playwright> <url>... → JSON { url: { words, title } }
// Words in the page after JavaScript ran (EHTML filled it in), to compare with the raw HTML.
import { createRequire } from 'module'

const [pwPath, ...urls] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwPath)

async function launch() {
  try {
    return await chromium.launch()
  } catch {
    return chromium.launch({ channel: 'chrome' })
  }
}

const browser = await launch()
const context = await browser.newContext({ ignoreHTTPSErrors: true })
const out = {}
for (const url of urls) {
  const page = await context.newPage()
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
    await page.waitForTimeout(300)
    out[url] = await page.evaluate(() => ({
      words: (document.body.innerText || '').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length,
      title: document.title
    }))
  } catch (error) {
    out[url] = { error: error.message.split('\n')[0] }
  } finally {
    await page.close()
  }
}
await browser.close()
process.stdout.write(JSON.stringify(out))
