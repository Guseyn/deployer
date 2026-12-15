import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'

import { isolatedDb, tmpProject } from './helpers.js'

let html, head, files, pages
before(async () => {
  await isolatedDb()
  html = await import('#web-app/lib/seo/html.js')
  head = await import('#web-app/lib/seo/headTags.js')
  files = await import('#web-app/lib/seo/files.js')
  pages = await import('#web-app/lib/seo/pages.js')
})

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Home | Site</title>
  <meta name="viewport" content="width=device-width">
  <meta name="description" content=
  "Multi-line
  description">
  <link rel="stylesheet" href="/css/a.css?v=1234abcd">
</head>
<body>
  <h1>Welcome</h1>
  <p>Visible text here.</p>
  <template is="e-reusable"><p>hidden template words words words</p></template>
  <e-json data-src="/api/x"></e-json>
  <script>var invisible = 'no'</script>
  <img src="/a.png"><img src="/b.png" alt="">
</body>
</html>
`

test('parseHtml sees only what a crawler without JavaScript sees', () => {
  const p = html.parseHtml(PAGE)
  assert.equal(p.title, 'Home | Site')
  assert.equal(p.description, 'Multi-line description')
  assert.deepEqual(p.h1, ['Welcome'])
  assert.equal(p.text, 'Welcome Visible text here.')
  assert.equal(p.images.filter(i => i.alt === undefined).length, 1)
  assert.equal(p.ehtmlRendered, true)
})

test('writeHead with unchanged values leaves the file byte-for-byte the same', () => {
  assert.equal(head.writeHead(PAGE, head.readHead(PAGE)), PAGE)
})

test('writeHead updates and inserts tags, adds a managed JSON-LD block, removes emptied tags', () => {
  const out = head.writeHead(PAGE, { title: 'New & title', canonical: 'https://a.com/', jsonLd: '{"@type":"WebSite"}' })
  assert.match(out, /<title>New &amp; title<\/title>/)
  assert.match(out, /<link rel="canonical" href="https:\/\/a.com\/">/)
  assert.match(out, /<script type="application\/ld\+json" data-seo="deployer">/)
  assert.ok(out.indexOf('canonical') < out.indexOf('stylesheet'), 'new tags go before stylesheets')
  const again = head.writeHead(out, { jsonLd: '{"@type":"Organization"}', description: '' })
  assert.equal((again.match(/data-seo="deployer"/g) || []).length, 1)
  assert.doesNotMatch(again, /name="description"/)
  assert.throws(() => head.writeHead(PAGE, { jsonLd: '{ broken' }), SyntaxError)
})

test('robots.txt allows everyone and lists only the AI crawlers opted out of', () => {
  const config = { disallow: ['/api/'], aiAnswer: 'allow', aiTraining: 'deny', botOverrides: { ClaudeBot: 'allow' } }
  const txt = files.robotsTxt(config, 'https://a.com')
  assert.match(txt, /User-agent: \*\nAllow: \/\nDisallow: \/api\//)
  assert.match(txt, /User-agent: GPTBot\nDisallow: \//)
  assert.doesNotMatch(txt, /User-agent: ClaudeBot/)
  assert.doesNotMatch(txt, /OAI-SearchBot/)
  assert.match(txt, /Sitemap: https:\/\/a.com\/sitemap.xml/)
})

for (const [shape, apiLine, expect] of [
  ['api: [ ... ]', "    api: [\n      endpoint('/x', 'GET', x)\n    ],", /api: \[\n      \.\.\.seoEndpoints\(\{ indexFile: '\.\/web-app\/static\/html\/index\.html' \}\),\n      endpoint/],
  ['api: []', '    api: [],', /api: \[\.\.\.seoEndpoints\(/],
  ['api,', '    api,', /api: \[\.\.\.seoEndpoints\(\{ indexFile: '\.\/web-app\/static\/html\/index\.html' \}\), \.\.\.api\],/]
]) {
  test(`routing patch handles ${shape}`, () => {
    const dir = tmpProject({
      'web-app/worker.js': `import server from '#nodes/server.js'\nimport app from '#nodes/app.js'\n\nserver(\n  app({\n    indexFile: './web-app/static/html/index.html',\n${apiLine}\n    static: []\n  })\n)()\n`
    })
    const r = files.routingPatch(dir, 'web-app')
    assert.ok(!r.error, r.error)
    assert.match(r.content, expect)
    assert.match(r.content, /import app from '#nodes\/app.js'\nimport seoEndpoints from '\.\/seo\/seoRoutes\.js'\n\nserver/)
    assert.doesNotMatch(r.content, /^\s*indexFile:/m)
  })
}

test('generated seoRoutes serves snapshots to crawlers and the live page to people', async () => {
  const dir = tmpProject({
    'package.json': '{"type":"module"}',
    'web-app/static/html/index.html': PAGE,
    'web-app/static/html/about.html': '<!DOCTYPE html><html><head><title>About</title></head><body><h1>About</h1></body></html>',
    'web-app/static/html/account/settings.html': '<!DOCTYPE html><html><head><title>S</title></head><body></body></html>',
    'web-app/worker.js': "app({\n  indexFile: './web-app/static/html/index.html',\n  api: []\n})\n"
  }, { git: true })
  const discovered = pages.discoverPages(dir, 'web-app')
  assert.deepEqual(discovered.filter(p => p.include).map(p => p.url).sort(), ['/', '/html/about.html', '/html/index.html'])
  const config = { siteName: 'T', summary: '', disallow: [], aiAnswer: 'allow', aiTraining: 'allow', botOverrides: {}, llms: true, snapshotForGoogle: false, indexnowKey: null, appRoot: 'web-app', pages: discovered }
  const plan = await files.planSeoFiles({ path: dir }, config, 'https://t.com')
  const { writePlanned } = await import('#web-app/lib/scriptTemplates.js')
  writePlanned(dir, plan.files, plan.files.map(f => f.path))
  const sitemap = fs.readFileSync(path.join(dir, 'web-app/seo/root/sitemap.xml'), 'utf8')
  assert.equal((sitemap.match(/<loc>/g) || []).length, 2, 'index file listed once')
  fs.mkdirSync(path.join(dir, 'web-app/seo/prerendered'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'web-app/seo/prerendered/index.html'), 'SNAPSHOT')

  const cwd = process.cwd()
  process.chdir(dir)
  try {
    const { default: seoEndpoints } = await import(path.join(dir, 'web-app/seo/seoRoutes.js'))
    const eps = seoEndpoints({ indexFile: './web-app/static/html/index.html' })
    const call = async (url, ua) => {
      const ep = eps.find(e => e.urlPattern.test(url))
      if (!ep) return null
      const res = {}
      await ep.handler({ stream: { respond: h => { res.head = h }, end: b => { res.body = String(b) } }, headers: { ':path': url, 'user-agent': ua } })
      return res
    }
    assert.equal((await call('/', 'Mozilla/5.0 (compatible; ClaudeBot/1.0)')).body, 'SNAPSHOT')
    const human = await call('/', 'Mozilla/5.0 Chrome/131')
    assert.match(human.body, /<h1>Welcome<\/h1>/)
    assert.equal(human.head.vary, 'User-Agent')
    assert.match((await call('/robots.txt', 'x')).body, /Sitemap: https:\/\/t.com\/sitemap.xml/)
    assert.equal(await call('/html/index.html?dev=true', 'x'), null, 'e-dev requests fall through')
    assert.equal(await call('/html/account/settings.html', 'x'), null, 'private pages are not routed')
  } finally {
    process.chdir(cwd)
  }
})

test('og:image check reads the size of a local image and explains what to fix', async () => {
  const { imageSize, checkOgImage, socialChecks } = await import('#web-app/lib/seo/social.js')
  const png = (w, h) => {
    const b = Buffer.alloc(24)
    b.write('\x89PNG\r\n\x1a\n', 0, 'binary')
    b.writeUInt32BE(13, 8)
    b.write('IHDR', 12)
    b.writeUInt32BE(w, 16)
    b.writeUInt32BE(h, 20)
    return b
  }
  assert.deepEqual(imageSize(png(1200, 630)), { type: 'png', width: 1200, height: 630 })
  const dir = tmpProject({})
  fs.mkdirSync(path.join(dir, 'web-app/static/images'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'web-app/static/images/og.png'), png(1200, 630))
  fs.writeFileSync(path.join(dir, 'web-app/static/images/small.png'), png(300, 300))
  const good = await checkOgImage({ projectPath: dir, appRoot: 'web-app', origin: 'https://t.com', imageUrl: 'https://t.com/images/og.png' })
  assert.equal(good.ok, true)
  const small = await checkOgImage({ projectPath: dir, appRoot: 'web-app', origin: 'https://t.com', imageUrl: '/images/small.png' })
  assert.equal(small.ok, false)
  assert.match(small.issues.join(' '), /relative path/)
  assert.match(small.issues.join(' '), /Too small/)
  const none = await checkOgImage({ projectPath: dir, appRoot: 'web-app', origin: 'https://t.com', imageUrl: '' })
  assert.match(none.fix.join(' '), /1200×630/)
  const checks = socialChecks({ title: 'T', description: 'D', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', ogUrl: '', ogType: '', twitterCard: '' })
  assert.equal(checks.find(c => c.label === 'og:image').ok, false)
  assert.equal(checks.find(c => c.label === 'og:title').ok, true, 'falls back to <title>')
})
