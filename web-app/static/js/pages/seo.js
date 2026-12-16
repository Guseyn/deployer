// SEO page: written for someone who isn't an SEO expert. Every check says what's wrong, why it
// matters and the exact fix. Live checks use the selected environment's domain.

let seo = null
const rendered = {}
const SEV = { error: 'failed', warn: 'partial', info: 'todo', ok: 'done' }
const sevPill = (s) => `<span data-pill data-status="${SEV[s]}">${s === 'warn' ? 'warning' : s === 'info' ? 'tip' : s}</span>`
const seoQ = () => (Shell.env ? `env=${Shell.env.id}` : '')
const seoUrl = (path, extra = '') => `/api/projects/${urlParams.id}/seo${path}?${[seoQ(), extra].filter(Boolean).join('&')}`
const tabBox = (name) => Shell.root.querySelector(`[data-seo-tab="${name}"]`)
const TAB_NAMES = ['guide', 'checker', 'keywords', 'head', 'sitemap', 'engines']

window.pageInit = async ({ root }) => {
  for (const k of Object.keys(rendered)) delete rendered[k]
  await loadSeo()
  const tabs = root.querySelector('e-tabs')
  tabs.addEventListener('click', (event) => {
    if (event.target.closest('e-tabs > nav > button')) queueMicrotask(renderCurrentTab)
  })
  // e-tabs builds its nav in a microtask
  setTimeout(renderCurrentTab, 0)
}

async function loadSeo() {
  seo = await api('GET', seoUrl(''))
  Shell.root.querySelector('[data-seo-origin]').innerHTML = seo.origin
    ? `Live checks use <b>${h(seo.origin)}</b> (environment <b>${h(Shell.env ? Shell.env.name : '')}</b>). Files are written into the project; deploy to publish them.`
    : 'This environment has no domain yet (Setup → step 2): guides and file editors work, live checks need the domain.'
  Shell.root.querySelector('[data-seo-audit]').innerHTML = seo.audit ? `last check ${timeAgo(seo.audit.at)}: <b>${seo.audit.score}/100</b>` : 'not checked yet'
}

function renderCurrentTab(force = false) {
  const tabs = Shell.root.querySelector('e-tabs')
  const index = Number(tabs.getAttribute('data-current-tab') || 0)
  const name = TAB_NAMES[index]
  if (!name || (rendered[name] && !force)) return
  rendered[name] = true
  ;({ guide, checker, keywords, head: headTab, sitemap, engines })[name]()
}

function openSeoTab(name) {
  const tabs = Shell.root.querySelector('e-tabs')
  tabs.selectTab(TAB_NAMES.indexOf(name))
  renderCurrentTab()
}

async function saveSeoConfig(patch, message = 'Saved') {
  const ok = await apiOrToast('PUT', seoUrl(''), patch)
  if (ok) {
    if (message) showSuccessToast(message)
    await loadSeo()
  }
  return ok
}

/* ══ Guide ═══════════════════════════════════════════════════════ */
function guideItem(n, title, level, text, tab) {
  const labels = { proven: 'proven', likely: 'likely helps', unproven: 'unproven' }
  return `
    <div data-guide-item>
      <span data-elm="n">${n}</span>
      <div>
        <h4 is="e-h">${title}${level ? `<span data-evidence data-level="${level}">${labels[level]}</span>` : ''}</h4>
        <p>${text}${tab ? ` <a href="#" onclick="event.preventDefault(); openSeoTab('${tab}')">Open →</a>` : ''}</p>
      </div>
    </div>`
}

function guide() {
  tabBox('guide').innerHTML = `
    <div is="e-stack" data-gap="xl">
      <div data-notice="warn"><b>Why this matters for an EHTML app:</b> pages are filled in the browser. Google runs JavaScript (later, on a second pass), Bing only partly, and AI crawlers (ChatGPT, Claude, Perplexity) not at all: they read the raw HTML. What isn't in that HTML doesn't exist for them. So titles, descriptions and key text belong in the static HTML, and the rest is covered by prerendered snapshots.</div>

      <div data-card is="e-stack" data-gap="lg">
        <h3 is="e-h">Search engines: the basics, in order</h3>
        <div data-guide-list>
          ${guideItem(1, 'Run the checker', 'proven', 'Fetches every public page without JavaScript, the way crawlers first see it, and lists what\'s missing, ranked by impact, each with the fix.', 'checker')}
          ${guideItem(2, 'One page per topic, one main keyword per page', 'proven', 'Decide what each public page should be found for (the words people actually type: see Keywords → Ideas). Two pages aiming at the same keyword compete with each other.', 'keywords')}
          ${guideItem(3, 'Title and description in the static HTML', 'proven', 'Title: unique per page, 30-60 characters, main keyword near the start. Description: 120-160 characters that make people click (it\'s not a ranking factor, but it\'s what the result shows).', 'head')}
          ${guideItem(4, 'One H1 and real text about the keyword', 'proven', 'One H1 that says what the page is about; H2s for sections; the keyword in the first paragraph, naturally. Thin pages (a few dozen words) rarely rank.', 'checker')}
          ${guideItem(5, 'Canonical URL and one address for the site', 'proven', 'Each page names its own canonical URL. https only, and www and the bare domain must not both serve pages (one redirects to the other).', 'head')}
          ${guideItem(6, 'sitemap.xml and robots.txt', 'proven', 'The sitemap lists public pages with their last change (from git); robots.txt points to it and keeps private areas out.', 'sitemap')}
          ${guideItem(7, 'Search Console and Bing Webmaster Tools', 'proven', 'Verify the domain (a DNS record at DigitalOcean), submit the sitemap, and watch which queries you appear for. Bing\'s index also feeds Copilot and DuckDuckGo. IndexNow tells Bing about changed pages right after a deploy.', 'engines')}
          ${guideItem(8, 'Internal links with descriptive text', 'proven', 'Link related pages to each other with words that describe the target ("lesson scheduling", not "click here").', 'keywords')}
          ${guideItem(9, 'Fast pages', 'proven', 'Core Web Vitals: largest content shown under 2.5 s, reactions under 200 ms, no layout jumps. Check a page with <a href="https://pagespeed.web.dev/" target="_blank" rel="noopener">PageSpeed Insights</a>.', null)}
          ${guideItem(10, 'Other sites linking to you', 'proven', 'Still one of the strongest signals, and the one no tool can do for you: directories of your field, partners, articles, comparison pages.', null)}
        </div>
      </div>

      <div data-card is="e-stack" data-gap="lg">
        <h3 is="e-h">AI answers (ChatGPT, Claude, Perplexity, Copilot, Google AI Overviews)</h3>
        <p data-font-size="sm" data-color="muted" style="margin:0">Honest status: this field is young. What's labelled proven is how the crawlers work; the rest is the best current evidence.</p>
        <div data-guide-list>
          ${guideItem(1, 'Content in the raw HTML', 'proven', 'AI crawlers don\'t run JavaScript. Prerendered snapshots give them the filled page; the page for people stays the same.', 'engines')}
          ${guideItem(2, 'Let the answer bots in', 'proven', 'robots.txt decides: OAI-SearchBot and ChatGPT-User (ChatGPT search), Claude-SearchBot and Claude-User, PerplexityBot. Blocking training crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot) is a separate choice and doesn\'t remove you from AI answers or Google Search.', 'sitemap')}
          ${guideItem(3, 'Be in Bing\'s index', 'likely', 'Copilot and DuckDuckGo answer from Bing, and ChatGPT search has used it among its sources. Verify in Bing Webmaster Tools and use IndexNow.', 'engines')}
          ${guideItem(4, 'Answer questions directly', 'likely', 'A question as a heading, the answer in the first sentence or two, then details. Concrete facts, numbers and dates. Research on generative engines (GEO, 2024) found citing sources, adding statistics and quotations raised visibility in AI answers noticeably.', 'keywords')}
          ${guideItem(5, 'Structured data', 'likely', 'Organization, WebSite and SoftwareApplication JSON-LD describe who you are unambiguously. FAQPage markup no longer gets rich results in Google (except government and health sites), but still states your Q&amp;A plainly.', 'head')}
          ${guideItem(6, 'Be mentioned where AI tools read', 'likely', 'Reviews, comparison articles, forums, Wikipedia-style references: answers often cite what many sources agree on.', null)}
          ${guideItem(7, 'llms.txt', 'unproven', 'A summary file for AI tools. Few crawlers fetch it and Google says it doesn\'t use it. It\'s cheap, so it\'s on by default; don\'t expect results from it.', 'sitemap')}
        </div>
        <div data-notice><b>Doesn't help (and can hurt):</b> keyword stuffing, hidden text for bots, showing crawlers different content than people (cloaking: the snapshots here are the same page), mass-produced pages.</div>
      </div>

      <div data-card is="e-stack" data-gap="lg">
        <h3 is="e-h">Social media previews</h3>
        <div data-guide-list>
          ${guideItem(1, 'Open Graph tags on every public page', 'proven', 'og:title, og:description, og:url and og:image decide how a link looks on Facebook, LinkedIn, Slack, iMessage, WhatsApp; twitter:card = summary_large_image for the big picture on X.', 'head')}
          ${guideItem(2, 'A 1200×630 image', 'proven', 'PNG or JPEG under 5 MB, at an absolute https URL. Keep the important part in the middle (some apps crop it square).', 'head')}
          ${guideItem(3, 'Refresh the platforms\' cache after changes', 'proven', 'They keep old previews for days: re-scrape with the <a href="https://developers.facebook.com/tools/debug/" target="_blank" rel="noopener">Facebook Sharing Debugger</a> and the <a href="https://www.linkedin.com/post-inspector/" target="_blank" rel="noopener">LinkedIn Post Inspector</a>. X has no validator anymore: compose a post to preview.', null)}
        </div>
      </div>
    </div>`
}

/* ══ Checker ═════════════════════════════════════════════════════ */
async function checker() {
  const box = tabBox('checker')
  box.innerHTML = '<p data-color="muted" data-font-size="sm">Loading…</p>'
  const a = await apiOrToast('GET', seoUrl('/audit'))
  box.innerHTML = `
    <div is="e-stack" data-gap="md">
      <div data-card data-toolbar>
        <button data-primary onclick="runSeoAudit(false)" ${seo.origin ? '' : 'disabled'}>Check ${h(seo.origin || 'the site')}</button>
        <button data-ghost onclick="runSeoAudit(true)" ${seo.origin && seo.playwright ? '' : 'disabled'} title="${seo.playwright ? '' : 'Needs Playwright in the project'}">Check + compare with JavaScript</button>
        <span data-font-size="sm" data-color="muted" data-flex-grow>Read-only requests to the live site, as an AI crawler would make. ${seo.playwright ? 'The comparison shows pages that look empty without JavaScript.' : 'The comparison needs Playwright in the project (npm i -D playwright).'}</span>
      </div>
      ${a ? auditResult(a) : '<div data-card data-empty>No check yet.</div>'}
    </div>`
}

function runSeoAudit(withJs) {
  return runJob(seoUrl('/audit'), { rendered: withJs }, async () => {
    await loadSeo()
    rendered.checker = false
    checker()
  })
}

function auditResult(a) {
  const issueRows = (issues) => issues
    .slice().sort((x, y) => ['error', 'warn', 'info'].indexOf(x.severity) - ['error', 'warn', 'info'].indexOf(y.severity))
    .map(i => `<tr><td>${sevPill(i.severity)}</td><td style="white-space:normal">${h(i.message)}</td><td data-font-size="sm" data-color="muted" style="white-space:normal">${h(i.hint)}</td></tr>`).join('')
  return `
    <div data-card is="e-stack" data-gap="sm">
      <div data-toolbar>
        <span data-score>${a.score}</span><span data-color="muted">/ 100</span>
        <span data-font-size="sm" data-color="muted" data-flex-grow>${h(a.origin)} · ${timeAgo(a.at)}${a.rendered ? ' · compared with JavaScript' : ''}</span>
      </div>
      ${a.site.issues.length ? `<table data-table><thead><tr><th></th><th>Site-wide</th><th>How to fix</th></tr></thead><tbody>${issueRows(a.site.issues)}</tbody></table>` : '<div data-notice="ok">No site-wide issues.</div>'}
      ${a.site.renderError ? `<div data-notice="warn" data-font-size="sm">${h(a.site.renderError)}</div>` : ''}
    </div>
    <div data-card is="e-stack" data-gap="sm">
      <strong>Pages (worst first)</strong>
      <table data-table>
        <thead><tr><th>Score</th><th>Page</th><th>Title</th><th data-num>Words${a.rendered ? ' (no JS / JS)' : ''}</th><th>Issues</th></tr></thead>
        <tbody>${a.pages.slice().sort((x, y) => x.score - y.score).map(p => `
          <tr>
            <td><span data-pill data-status="${p.score >= 85 ? 'done' : p.score >= 60 ? 'partial' : 'failed'}">${p.score}</span></td>
            <td data-mono data-font-size="sm"><a href="${h(a.origin + p.url)}" target="_blank" rel="noopener">${h(p.url)}</a>${p.prerendered ? ' <span data-pill data-status="done">snapshot</span>' : ''}</td>
            <td data-font-size="sm">${h(p.title || '—')}</td>
            <td data-num>${p.words ?? '—'}${p.renderedWords != null ? ` / ${p.renderedWords}` : ''}</td>
            <td style="white-space:normal"><details><summary data-font-size="sm">${p.issues.filter(i => i.severity === 'error').length} errors · ${p.issues.filter(i => i.severity === 'warn').length} warnings · ${p.issues.filter(i => i.severity === 'info').length} tips</summary>
              <table data-table><tbody>${issueRows(p.issues)}</tbody></table></details></td>
          </tr>`).join('')}</tbody>
      </table>
    </div>`
}

/* ══ Keywords ════════════════════════════════════════════════════ */
let kwTab = sessionStorage.getItem('kw-tab') || 'map'
let kwData = null
const kwBody = (html) => { Shell.root.querySelector('#kw-body').innerHTML = html }
const quote = (s) => h(s).replace(/'/g, '&#39;')

async function keywords() {
  const box = tabBox('keywords')
  box.innerHTML = '<p data-color="muted" data-font-size="sm">Loading…</p>'
  kwData = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords?${seoQ()}`)
  if (!kwData) return
  const s = kwData.sources
  box.innerHTML = `
    <div is="e-stack" data-gap="md">
      <div data-card data-toolbar>
        <span data-font-size="sm">Search data:</span>
        <span data-pill data-status="${s.gsc ? 'done' : 'todo'}">Search Console ${s.gsc ? 'connected' : 'not connected'}</span>
        <span data-font-size="sm" data-color="muted" data-flex-grow>${kwData.data.rows ? `${kwData.data.rows.toLocaleString()} rows, up to ${h(kwData.data.lastDate)}` : 'no data yet (optional: the other tools work without it)'}</span>
        ${s.gsc ? '' : '<button data-ghost onclick="connectGsc()">Connect Search Console</button>'}
        <button data-ghost onclick="syncKeywords()" ${s.gsc ? '' : 'disabled'}>Sync Search Console</button>
      </div>
      <nav data-subtabs id="kw-tabs">
        ${[['map', 'Keyword per page'], ['onpage', 'On-page check'], ['ideas', 'Ideas'], ['opps', 'Opportunities'], ['links', 'Internal links'], ['queries', 'Search queries']].map(([k, label]) => `<button data-kw="${k}" aria-pressed="${k === kwTab}" onclick="kwSelect('${k}')">${label}</button>`).join('')}
      </nav>
      <div id="kw-body"></div>
    </div>`
  kwSelect(kwTab)
}

function kwSelect(tab) {
  kwTab = tab
  sessionStorage.setItem('kw-tab', tab)
  Shell.root.querySelectorAll('#kw-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-kw') === tab)))
  ;({ map: kwMap, onpage: kwOnPage, ideas: kwIdeas, opps: kwOpps, links: kwLinks, queries: kwQueries })[tab]()
}

function syncKeywords() {
  return runJob(`/api/projects/${urlParams.id}/keywords/sync?${seoQ()}`, {}, () => keywords())
}

async function connectGsc() {
  const r = await apiOrToast('POST', '/api/seo/gsc/connect')
  if (r) {
    window.open(r.url, '_blank', 'noopener')
    showInfoToast('Finish in the Google tab, then press Sync Search Console', 6000)
  }
}

const pageOptions = (selected) => '<option value="">— no page —</option>' + kwData.pages.map(p => `<option value="${h(p.url)}" ${p.url === selected ? 'selected' : ''}>${h(p.url)}</option>`).join('')
const pos = (p) => p == null ? '—' : p.toFixed(1)

function kwMap() {
  const rows = kwData.keywords
  kwBody(`
    <div data-card is="e-stack" data-gap="md">
      <p data-font-size="sm" data-color="muted" style="margin:0">Give each public page one <b>primary</b> keyword (what it should be found for) and a few <b>secondary</b> ones. Then the On-page check shows where each one is missing. With Search Console connected, position and clicks are the last 28 days.</p>
      <form data-inline-form onsubmit="event.preventDefault(); addKeyword(this)">
        <label style="flex:1">Keyword <input data-input name="keyword" required style="width:100%" placeholder="music lesson scheduling software"></label>
        <label>Page <select data-input name="targetUrl">${pageOptions('')}</select></label>
        <label>Role <select data-input name="role"><option>primary</option><option>secondary</option></select></label>
        <button data-primary type="submit">Add</button>
      </form>
      ${rows.length ? `
      <div data-table-wrap><table data-table>
        <thead><tr><th>Keyword</th><th>Page</th><th>Role</th><th data-num>Position</th><th data-num>Clicks</th><th data-num>Impr.</th><th></th></tr></thead>
        <tbody>${rows.map(k => `<tr>
            <td>${h(k.keyword)}</td>
            <td><select data-input style="min-width:0" onchange="updateKeyword(${k.id}, { targetUrl: this.value })">${pageOptions(k.targetUrl)}</select></td>
            <td><select data-input style="min-width:0" onchange="updateKeyword(${k.id}, { role: this.value })"><option ${k.role === 'primary' ? 'selected' : ''}>primary</option><option ${k.role === 'secondary' ? 'selected' : ''}>secondary</option></select></td>
            <td data-num>${pos(k.position)}</td><td data-num>${k.clicks}</td><td data-num>${k.impressions}</td>
            <td><button data-ghost="danger" onclick="removeKeyword(${k.id})">Remove</button></td>
          </tr>`).join('')}</tbody>
      </table></div>` : '<p data-color="muted">No keywords yet. Add one, or pick from Ideas.</p>'}
    </div>`)
}

async function addKeyword(form) {
  const data = Object.fromEntries(new FormData(form))
  if (await apiOrToast('POST', `/api/projects/${urlParams.id}/keywords`, data)) keywords()
}
async function updateKeyword(id, patch) {
  if (await apiOrToast('PATCH', `/api/keywords/${id}`, patch)) showSuccessToast('Saved', 1500)
}
async function removeKeyword(id) {
  if (await apiOrToast('DELETE', `/api/keywords/${id}`)) keywords()
}

async function kwOnPage() {
  kwBody('<p data-color="muted" data-font-size="sm">Checking…</p>')
  const list = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords/onpage?${seoQ()}`)
  if (!list) return
  kwBody(list.length === 0 ? '<div data-card data-empty>Give pages their keywords in "Keyword per page" first.</div>' : list.map(r => `
    <div data-card is="e-stack" data-gap="sm" style="margin-bottom:.6rem">
      <div data-toolbar>
        <strong>${h(r.keyword)}</strong><span data-mono data-font-size="sm">${h(r.url)}</span>
        <span data-font-size="sm" data-color="muted" data-flex-grow>${h(r.role)} · read from the ${r.source === 'snapshot' ? 'prerendered snapshot' : 'page file (no snapshot yet)'} · ${r.occurrences}× in ${r.words} words</span>
        <span data-pill data-status="${r.score >= 80 ? 'done' : r.score >= 50 ? 'partial' : 'failed'}">${r.score}%</span>
      </div>
      <table data-table><tbody>${r.checks.map(c => `<tr>
        <td>${c.ok ? '<span data-pill data-status="done">yes</span>' : c.partial ? '<span data-pill data-status="partial">partly</span>' : `<span data-pill data-status="${c.optional ? 'todo' : 'failed'}">no</span>`}</td>
        <td>${h(c.label)}</td>
        <td data-font-size="sm" data-color="muted" style="white-space:normal">${c.ok ? '' : h(c.hint)}${!c.ok && c.where === 'head' ? ' <a href="#" onclick="event.preventDefault(); openSeoTab(\'head\')">Edit head tags →</a>' : ''}</td>
      </tr>`).join('')}</tbody></table>
    </div>`).join(''))
}

function kwIdeas() {
  kwBody(`
    <div data-card is="e-stack" data-gap="md">
      <form data-inline-form onsubmit="event.preventDefault(); loadIdeas(this)">
        <label style="flex:1">Start from <input data-input name="seed" required style="width:100%" placeholder="music lessons"></label>
        <label>Depth <select data-input name="depth"><option value="quick">quick</option><option value="deep">deep (+ a–z)</option></select></label>
        <button data-primary type="submit">Find ideas</button>
      </form>
      <p data-font-size="sm" data-color="muted" style="margin:0">What people type, from Google and Bing autocomplete (cached for a week). Suggested by both engines = more common. Questions are good headings for answer-style sections.</p>
      <div id="ideas"></div>
    </div>`)
}

async function loadIdeas(form) {
  const data = Object.fromEntries(new FormData(form))
  const target = Shell.root.querySelector('#ideas')
  target.innerHTML = '<p data-color="muted" data-font-size="sm">Looking up…</p>'
  const r = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords/ideas?seed=${encodeURIComponent(data.seed)}&depth=${data.depth}`)
  if (!r) { target.innerHTML = ''; return }
  target.innerHTML = `
    <div data-table-wrap><table data-table><tbody>${r.ideas.map(i => `<tr>
      <td>${h(i.idea)} <span data-font-size="sm" data-color="muted">${h(i.sources.join(' + '))}</span>${i.question ? ' <span data-pill data-status="todo">question</span>' : ''}${i.siteAppears ? ' <span data-pill data-status="done">you appear</span>' : ''}</td>
      <td style="text-align:right">${i.tracked ? '<span data-font-size="sm" data-color="muted">added</span>' : `<button data-ghost onclick="quickAdd(this, '${quote(i.idea)}')">Add</button>`}</td>
    </tr>`).join('') || '<tr><td data-color="muted">No suggestions.</td></tr>'}</tbody></table></div>`
}

async function quickAdd(button, keyword) {
  if (await apiOrToast('POST', `/api/projects/${urlParams.id}/keywords`, { keyword, role: 'secondary' })) {
    button.outerHTML = '<span data-font-size="sm" data-color="muted">added</span>'
    kwData.keywords.push({ keyword })
  }
}

async function kwOpps() {
  kwBody('<p data-color="muted" data-font-size="sm">Analyzing…</p>')
  const o = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords/opportunities?days=28`)
  if (!o) return
  if (o.totalQueries === 0) {
    kwBody('<div data-card data-empty>Needs Search Console data: connect it and sync.</div>')
    return
  }
  const table = (title, list, cols) => `
    <div data-card is="e-stack" data-gap="sm">
      <strong>${title} <span data-font-size="sm" data-color="muted">(${list.length})</span></strong>
      ${list.length ? `<p data-font-size="sm" data-color="muted" style="margin:0">${h(list[0].why)}</p>
      <div data-table-wrap><table data-table><thead><tr><th>Query</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}<th></th></tr></thead>
      <tbody>${list.map(q => `<tr><td>${h(q.query)}</td>${cols.map(c => `<td>${c[1](q)}</td>`).join('')}<td><button data-ghost onclick="quickAdd(this, '${quote(q.query)}')">Track</button></td></tr>`).join('')}</tbody></table></div>` : '<p data-font-size="sm" data-color="muted">None.</p>'}
    </div>`
  const base = [['Page', q => `<span data-mono data-font-size="sm">${h(q.page)}</span>`], ['Position', q => q.position.toFixed(1)], ['Impr.', q => q.impressions], ['CTR', q => `${(q.ctr * 100).toFixed(1)}%`]]
  kwBody(`
    <div is="e-stack" data-gap="md">
      <p data-font-size="sm" data-color="muted">Last ${o.days} days, ${o.totalQueries} queries.</p>
      ${table('Almost on page 1 (positions 5-20)', o.striking, base)}
      ${table('Seen but rarely clicked', o.lowCtr, [...base, ['Typical', q => `${(q.expected * 100).toFixed(0)}%`]])}
      ${table('Questions → answer them on the page', o.questions, base)}
      ${table('Content gaps', o.gaps, base)}
      ${table('Pages competing for one query', o.cannibal, [['Pages', q => q.competing.map(c => `<span data-mono data-font-size="sm">${h(c.page)}</span> (${c.impressions}, pos ${c.position.toFixed(1)})`).join('<br>')]])}
      ${o.dupTargets.length ? `<div data-notice="warn" data-font-size="sm">Same primary keyword on several pages: ${o.dupTargets.map(d => `${h(d.keyword)} → ${d.pages.map(h).join(', ')}`).join('; ')}</div>` : ''}
    </div>`)
}

async function kwLinks() {
  kwBody('<p data-color="muted" data-font-size="sm">Scanning pages…</p>')
  const list = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords/links?${seoQ()}`)
  if (!list) return
  kwBody(`<div data-card is="e-stack" data-gap="sm">
    <p data-font-size="sm" data-color="muted" style="margin:0">Pages that mention a keyword but don't link to the page that targets it. A link with the keyword as its text tells engines which page is about it.</p>
    ${list.length ? `<div data-table-wrap><table data-table><thead><tr><th>On page</th><th>Mentions</th><th>Link to</th><th>Context</th></tr></thead>
      <tbody>${list.map(l => `<tr><td data-mono data-font-size="sm">${h(l.from)}</td><td>${h(l.keyword)}</td><td data-mono data-font-size="sm">${h(l.to)}</td><td data-font-size="sm" data-color="muted">…${h(l.context)}…</td></tr>`).join('')}</tbody></table></div>` : '<p data-color="muted" data-font-size="sm">Nothing to suggest (or no keywords with pages yet).</p>'}
  </div>`)
}

async function kwQueries() {
  kwBody('<p data-color="muted" data-font-size="sm">Loading…</p>')
  const rows = await apiOrToast('GET', `/api/projects/${urlParams.id}/keywords/queries?days=28`)
  if (!rows) return
  const path = (p) => { try { return new URL(p).pathname } catch { return p || '' } }
  kwBody(`<div data-card is="e-stack" data-gap="sm"><strong>Google (Search Console), last 28 days</strong>
    ${rows.length ? `<div data-table-wrap><table data-table><thead><tr><th>Query</th><th>Page</th><th data-num>Clicks</th><th data-num>Impr.</th><th data-num>CTR</th><th data-num>Position</th><th></th></tr></thead>
    <tbody>${rows.slice(0, 200).map(q => `<tr><td>${h(q.query)}</td><td data-mono data-font-size="sm">${h(path(q.page))}</td><td data-num>${q.clicks}</td><td data-num>${q.impressions}</td><td data-num>${(q.ctr * 100).toFixed(1)}%</td><td data-num>${pos(q.position)}</td>
      <td>${kwData.keywords.some(k => k.keyword === q.query) ? '' : `<button data-ghost onclick="quickAdd(this, '${quote(q.query)}')">Track</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<p data-color="muted" data-font-size="sm">No data yet.</p>'}
  </div>`)
}

/* ══ Head and social ═════════════════════════════════════════════ */
let headData = null

function headTab() {
  const pages = seo.config.pages.filter(p => p.include && seo.uniqueUrls.includes(p.url))
  tabBox('head').innerHTML = `
    <div is="e-stack" data-gap="md">
      <div data-card data-toolbar>
        <label data-form-field data-flex-grow style="flex-direction:row;align-items:center;gap:var(--e-spacing-sm)">Page
          <select data-input id="head-page" onchange="loadHead(this.value)" style="flex:1">${pages.map(p => `<option value="${h(p.file)}">${h(p.url)} · ${h(p.title || '')}</option>`).join('')}</select>
        </label>
      </div>
      <div id="social-box"></div>
      <div id="head-editor"></div>
    </div>`
  if (pages.length) loadHead(pages[0].file)
  else Shell.root.querySelector('#head-editor').innerHTML = '<div data-card data-empty>No public pages: choose them in Sitemap and robots.</div>'
}

async function loadHead(file) {
  const target = Shell.root.querySelector('#head-editor')
  target.innerHTML = '<p data-color="muted" data-font-size="sm">Loading…</p>'
  const r = await apiOrToast('GET', seoUrl('/head', `file=${encodeURIComponent(file)}`))
  if (!r) return
  headData = r
  const v = r.head
  const counter = (id, min, max) => `<span data-font-size="sm" data-color="muted" data-counter="${id}" data-min="${min}" data-max="${max}"></span>`
  const field = (key, label, extra = '') => `<label data-form-field>${label}<input data-input data-head="${key}" value="${h(v[key])}" ${extra}></label>`
  target.innerHTML = `
    <div data-card is="e-stack" data-gap="md">
      <h3 is="e-h">Head tags</h3>
      <p data-font-size="sm" data-color="muted" style="margin:0">Written into <code>${h(r.file)}</code> itself, so crawlers and link previews get them without JavaScript. Empty a field to remove its tag. You'll see the diff before anything is saved.</p>
      <label data-form-field>Title ${counter('title', 30, 60)}<input data-input data-head="title" value="${h(v.title)}"></label>
      <label data-form-field>Description ${counter('description', 120, 160)}<textarea data-input data-head="description" rows="2">${h(v.description)}</textarea></label>
      <div data-form-fields>
        ${field('canonical', 'Canonical URL', `placeholder="${h(seo.origin || '')}${h(r.url)}"`)}
        ${field('lang', 'Language', 'placeholder="en"')}
        ${field('robots', 'Robots', 'placeholder="index, follow"')}
      </div>
      <h4 is="e-h">Social (Open Graph and X)</h4>
      <div data-form-fields>
        ${field('ogTitle', 'og:title')}${field('ogDescription', 'og:description')}
        ${field('ogImage', 'og:image (1200×630, absolute URL)')}${field('ogUrl', 'og:url')}
        ${field('ogType', 'og:type', 'placeholder="website"')}${field('twitterCard', 'twitter:card', 'placeholder="summary_large_image"')}
      </div>
      <div data-actions><button data-ghost type="button" onclick="copyToOg()">Fill social tags from title, description and canonical</button></div>
      <div is="e-stack" data-gap="xs">
        <div data-toolbar>
          <strong data-font-size="sm" data-flex-grow>JSON-LD structured data ${v.otherJsonLd ? `<span data-color="muted">(${v.otherJsonLd} other block(s) in the page are kept)</span>` : ''}</strong>
          ${Object.keys(r.templates).map(t => `<button data-ghost type="button" onclick="insertJsonLd('${t}')">+ ${t}</button>`).join('')}
        </div>
        <textarea data-input="code" data-head="jsonLd" rows="10" spellcheck="false" placeholder="{ &quot;@context&quot;: &quot;https://schema.org&quot;, … }">${h(v.jsonLd)}</textarea>
        <span data-font-size="sm" data-color="muted">After deploying, test it with <a href="https://search.google.com/test/rich-results" target="_blank" rel="noopener">Google's Rich Results Test</a> or the <a href="https://validator.schema.org/" target="_blank" rel="noopener">Schema validator</a>.</span>
      </div>
      <div data-actions><button data-primary onclick="previewHead(this)">Review and save</button></div>
    </div>`
  target.querySelectorAll('[data-head]').forEach(i => i.addEventListener('input', updateCounters))
  updateCounters()
  loadSocial(file)
}

async function loadSocial(file) {
  const box = Shell.root.querySelector('#social-box')
  box.innerHTML = '<p data-color="muted" data-font-size="sm">Building previews…</p>'
  const r = await apiOrToast('GET', seoUrl('/social', `file=${encodeURIComponent(file)}`))
  if (!r) { box.innerHTML = ''; return }
  const img = r.preview.localImage
    ? `/api/projects/${urlParams.id}/seo/asset?path=${encodeURIComponent(r.preview.localImage)}`
    : r.preview.image
  const imgStyle = img ? `style="background-image:url('${h(img)}')"` : ''
  const noImg = img ? '' : 'no image'
  const t = h(r.preview.title || '(no title)')
  const d = h(r.preview.description || '')
  const host = h(r.host || 'example.com')
  box.innerHTML = `
    <div data-card is="e-stack" data-gap="md">
      <h3 is="e-h">How a shared link looks</h3>
      <div data-previews>
        <div><div data-preview-caption>Facebook · LinkedIn</div>
          <div data-preview><div data-elm="img" ${imgStyle}>${noImg}</div><div data-elm="meta"><span data-elm="host">${host}</span><span data-elm="t">${t}</span><span data-elm="d">${d}</span></div></div></div>
        <div><div data-preview-caption>X</div>
          <div data-preview="x"><div data-elm="img" ${imgStyle}>${noImg}</div><div data-elm="meta"><span data-elm="t">${t}</span><span data-elm="host">From ${host}</span></div></div></div>
        <div><div data-preview-caption>Slack · iMessage</div>
          <div data-preview="chat"><div data-elm="meta"><span data-elm="host">${host}</span><span data-elm="t">${t}</span><span data-elm="d">${d}</span></div><div data-elm="img" ${imgStyle}>${noImg}</div></div></div>
      </div>
      <div data-check-lines>${r.checks.map(c => `
        <div><span data-elm="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'}</span><span><b>${h(c.label)}</b></span><span data-elm="detail">${h(c.why)}</span></div>`).join('')}
        <div><span data-elm="${r.image.ok ? 'ok' : 'bad'}">${r.image.ok ? '✓' : '✗'}</span><span><b>Image</b>${r.image.size && r.image.size.width ? ` ${r.image.size.width}×${r.image.size.height} ${h(r.image.size.type)}` : ''}${r.image.bytes ? `, ${formatBytes(r.image.bytes)}` : ''}</span>
          <span data-elm="detail">${r.image.issues.length ? r.image.issues.map(h).join(' · ') : 'Good for every platform'}${r.image.fix.length ? `<br>Fix: ${r.image.fix.map(h).join(' · ')}` : ''}</span></div>
      </div>
      <p data-font-size="sm" data-color="muted" style="margin:0">Approximate: each app draws its own card. After deploying, platforms may still show the old preview until you re-scrape it (see Guide → Social media previews).</p>
    </div>`
}

function updateCounters() {
  Shell.root.querySelectorAll('[data-counter]').forEach(c => {
    const key = c.getAttribute('data-counter')
    const len = Shell.root.querySelector(`[data-head="${key}"]`).value.trim().length
    const ok = len >= Number(c.getAttribute('data-min')) && len <= Number(c.getAttribute('data-max'))
    c.textContent = `· ${len} characters${ok ? '' : ` (aim for ${c.getAttribute('data-min')}-${c.getAttribute('data-max')})`}`
    c.style.color = ok ? '' : 'var(--st-partial)'
  })
}

const headValues = () => Object.fromEntries([...Shell.root.querySelectorAll('[data-head]')].map(i => [i.getAttribute('data-head'), i.value.trim()]))

function copyToOg() {
  const v = headValues()
  const set = (k, val) => { Shell.root.querySelector(`[data-head="${k}"]`).value = val }
  set('ogTitle', v.title)
  set('ogDescription', v.description)
  set('ogUrl', v.canonical || `${seo.origin || ''}${headData.url}`)
  if (!v.ogType) set('ogType', 'website')
  if (!v.twitterCard) set('twitterCard', 'summary_large_image')
}

function insertJsonLd(type) {
  const area = Shell.root.querySelector('[data-head="jsonLd"]')
  const template = headData.templates[type]
  let current = null
  try { current = area.value.trim() ? JSON.parse(area.value) : null } catch {}
  let next = template
  if (current) {
    const items = current['@graph'] || [current]
    const strip = ({ '@context': _, ...rest }) => rest
    next = { '@context': 'https://schema.org', '@graph': [...items.map(strip), strip(template)] }
  }
  area.value = JSON.stringify(next, null, 2)
}

function previewHead(button) {
  return busy(button, async () => {
    const r = await apiOrToast('PUT', seoUrl('/head'), { file: headData.file, values: headValues(), write: false })
    if (!r) return
    if (!r.changed) {
      showInfoToast('No changes')
      return
    }
    const paths = await reviewChanges({
      title: 'Head tags',
      files: [{ path: headData.file, status: 'changed', selected: true, diff: r.diff, why: 'only the tags you changed' }],
      confirmText: 'Save'
    })
    if (paths === null || !paths.length) return
    const saved = await apiOrToast('PUT', seoUrl('/head'), { file: headData.file, values: headValues(), write: true })
    if (saved) {
      showSuccessToast(saved.written ? 'Saved: commit and deploy (git pull)' : 'Nothing changed', 5000)
      loadHead(headData.file)
    }
  })
}

/* ══ Sitemap and robots ══════════════════════════════════════════ */
const FREQS = ['', 'daily', 'weekly', 'monthly', 'yearly']

function sitemap() {
  const c = seo.config
  const row = (p) => `
    <tr>
      <td><input type="checkbox" data-page-url="${h(p.url)}" ${p.include ? 'checked' : ''}></td>
      <td data-mono title="${h(p.file)}">${h(p.url)}${p.include && !seo.uniqueUrls.includes(p.url) ? ' <span data-font-size="sm" data-color="muted">(same file as another URL: listed once)</span>' : ''}</td>
      <td data-font-size="sm">${h(p.title || '')}</td>
      <td><select data-input data-freq="${h(p.url)}" style="min-width:0">${FREQS.map(f => `<option value="${f}" ${f === (p.changefreq || '') ? 'selected' : ''}>${f || '—'}</option>`).join('')}</select></td>
      <td><input data-input data-priority="${h(p.url)}" value="${p.priority}" style="width:4.5rem;min-width:0" inputmode="decimal"></td>
    </tr>`
  tabBox('sitemap').innerHTML = `
    <div is="e-stack" data-gap="md">
      <div data-card is="e-stack" data-gap="sm">
        <h3 is="e-h">Pages in the sitemap</h3>
        <p data-font-size="sm" data-color="muted" style="margin:0">Checked pages go into sitemap.xml, llms.txt and prerendering. Leave out accounts, sign-in, emails and anything private. <b>lastmod</b> comes from the page file's last git commit. Google ignores changefreq and priority; Bing and others may read them.</p>
        <div data-table-wrap><table data-table>
          <thead><tr><th></th><th>URL</th><th>Title</th><th>Change freq.</th><th>Priority</th></tr></thead>
          <tbody>${c.pages.filter(p => p.include).map(row).join('')}</tbody>
        </table></div>
        <details><summary data-font-size="sm">Not in the sitemap (${c.pages.filter(p => !p.include).length})</summary>
          <div data-table-wrap><table data-table><tbody>${c.pages.filter(p => !p.include).map(row).join('')}</tbody></table></div>
        </details>
      </div>
      <div data-card is="e-stack" data-gap="sm">
        <h3 is="e-h">robots.txt and AI crawlers</h3>
        <div data-form-fields>
          <label data-form-field>Site name <input data-input id="site-name" value="${h(c.siteName)}"></label>
          <label data-form-field>Keep out (paths, comma separated) <input data-input id="disallow" value="${h(c.disallow.join(', '))}"></label>
          <label data-form-field>AI answer engines
            <select data-input id="ai-answer"><option value="allow">allow: appear in AI answers</option><option value="deny">block</option></select></label>
          <label data-form-field>AI training crawlers
            <select data-input id="ai-training"><option value="allow">allow</option><option value="deny">block</option></select></label>
        </div>
        <details><summary data-font-size="sm">Per crawler</summary>
          <div data-table-wrap><table data-table><thead><tr><th>Token</th><th>Owner</th><th>Does</th><th>Policy</th></tr></thead>
          <tbody>${seo.bots.map(b => `<tr><td data-mono>${h(b.token)}</td><td>${h(b.owner)}</td><td data-font-size="sm" style="white-space:normal">${h(b.what)}</td>
            <td><select data-input style="min-width:0" data-bot="${h(b.token)}"><option value="">group default (${b.group === 'answer' ? c.aiAnswer : c.aiTraining})</option><option value="allow" ${c.botOverrides[b.token] === 'allow' ? 'selected' : ''}>allow</option><option value="deny" ${c.botOverrides[b.token] === 'deny' ? 'selected' : ''}>block</option></select></td></tr>`).join('')}</tbody></table></div>
        </details>
        <label data-font-size="sm" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="llms" ${c.llms ? 'checked' : ''}> Also write llms.txt (unproven, cheap)</label>
        <label data-form-field>llms.txt summary (empty = the home page's description)<textarea data-input id="summary" rows="2">${h(c.summary)}</textarea></label>
      </div>
      <div data-actions>
        <button data-primary onclick="saveSitemap(this)" ${seo.origin ? '' : 'disabled'}>Save and review files</button>
        ${seo.origin ? '' : '<span data-font-size="sm" data-color="muted">The files need the domain (Setup → step 2).</span>'}
      </div>
    </div>`
  Shell.root.querySelector('#ai-answer').value = c.aiAnswer
  Shell.root.querySelector('#ai-training').value = c.aiTraining
}

function saveSitemap(button) {
  return busy(button, async () => {
    const box = tabBox('sitemap')
    const pages = [...box.querySelectorAll('[data-page-url]')].map(cb => {
      const url = cb.getAttribute('data-page-url')
      return {
        url,
        include: cb.checked,
        changefreq: box.querySelector(`[data-freq="${CSS.escape(url)}"]`).value,
        priority: Number(box.querySelector(`[data-priority="${CSS.escape(url)}"]`).value) || 0.5
      }
    })
    const botOverrides = Object.fromEntries([...box.querySelectorAll('[data-bot]')].filter(s => s.value).map(s => [s.getAttribute('data-bot'), s.value]))
    const ok = await saveSeoConfig({
      pages,
      botOverrides,
      siteName: box.querySelector('#site-name').value.trim(),
      disallow: box.querySelector('#disallow').value.split(',').map(s => s.trim()).filter(Boolean),
      aiAnswer: box.querySelector('#ai-answer').value,
      aiTraining: box.querySelector('#ai-training').value,
      llms: box.querySelector('#llms').checked,
      summary: box.querySelector('#summary').value.trim()
    }, null)
    if (!ok) return
    sitemap()
    await reviewSeoFiles()
  })
}

async function reviewSeoFiles() {
  const plan = await apiOrToast('GET', seoUrl('/plan'))
  if (!plan) return
  const paths = await reviewChanges({
    title: 'SEO files',
    intro: 'Served at the site root by seoRoutes.js. Then commit, push and deploy: the first time (routes change) needs "Restart app"; later changes only need "Git pull".',
    files: plan.files,
    notes: plan.notes,
    confirmText: 'Write files'
  })
  if (paths === null) return
  const r = await apiOrToast('POST', seoUrl('/write'), { paths })
  if (r) showSuccessToast(r.written.length ? `Wrote ${r.written.length} file(s): commit and deploy` : 'Nothing to change', 6000)
}

/* ══ Prerender and engines ═══════════════════════════════════════ */
function engines() {
  const c = seo.config
  const snaps = seo.snapshots
  const pages = c.pages.filter(p => p.include)
  const v = seo.verification
  const domain = seo.origin ? new URL(seo.origin).hostname : 'your domain'
  const state = (s) => s === 'found' ? '<span data-pill data-status="done">record found</span>' : s === 'missing' ? '<span data-pill data-status="partial">record not visible yet</span>' : '<span data-pill data-status="todo">not set up</span>'
  tabBox('engines').innerHTML = `
    <div is="e-stack" data-gap="md">
      <div data-card is="e-stack" data-gap="sm">
        <h3 is="e-h">Prerendered snapshots</h3>
        <p data-font-size="sm" data-color="muted" style="margin:0">Each public page is rendered in a headless browser after EHTML filled it. seoRoutes.js serves the snapshot only to crawlers (AI bots, Bing, link previews${c.snapshotForGoogle ? ', Google' : ''}); people always get the live page. Same content, rendered ahead of time. Run it again after content changes, then commit and git pull.</p>
        ${seo.playwright ? '' : '<div data-notice="warn" data-font-size="sm">Playwright isn\'t installed in this project: run <code>npm i -D playwright</code> there (installed Chrome is used if Playwright\'s browser isn\'t downloaded).</div>'}
        <div data-form-fields>
          <label data-form-field>Render from <input data-input id="prerender-base" value="${h(seo.origin || '')}" placeholder="https://127.0.0.1:8004"></label>
        </div>
        <label data-font-size="sm" style="display:flex;align-items:center;gap:6px"><input type="checkbox" ${c.snapshotForGoogle ? 'checked' : ''} onchange="saveSeoConfig({ snapshotForGoogle: this.checked })"> Also serve snapshots to Googlebot (it renders JavaScript itself, so it's off by default)</label>
        <div data-actions><button data-primary onclick="runPrerender()" ${seo.playwright ? '' : 'disabled'}>Prerender ${pages.length} page(s)</button></div>
        <div data-table-wrap><table data-table><thead><tr><th>Page</th><th>Snapshot</th><th data-num>Words</th><th>Rendered</th></tr></thead>
        <tbody>${pages.map(p => {
          const s = snaps[p.url]
          return `<tr><td data-mono>${h(p.url)}</td><td>${s ? `<span data-pill data-status="done">${h(s.snapshot)}</span>` : '<span data-pill data-status="todo">none</span>'}</td><td data-num>${s ? s.words : ''}</td><td data-font-size="sm">${s ? timeAgo(s.renderedAt) : ''}</td></tr>`
        }).join('')}</tbody></table></div>
        <p data-font-size="sm" data-color="muted" style="margin:0">Check after deploying: <code>curl -sI -A ClaudeBot ${h(seo.origin || 'https://example.com')}/</code> answers with <code>x-prerendered: 1</code>.</p>
      </div>

      <div data-card is="e-stack" data-gap="sm">
        <div data-toolbar><h3 is="e-h" data-flex-grow>Google Search Console</h3>${state(v.google)}</div>
        <ol data-steps-list>
          <li>Open <a href="https://search.google.com/search-console/welcome" target="_blank" rel="noopener">Search Console</a> and add a <b>Domain</b> property: <code data-copy onclick="copyText('${h(domain)}')">${h(domain)}</code>.</li>
          <li>Copy the TXT value it shows (<code>google-site-verification=…</code>), paste it below and press <b>Show DNS record</b>.</li>
          <li>Add that record at DigitalOcean (Networking → Domains → ${h(domain)}), wait until it shows as found here, then press <b>Verify</b> in Search Console.</li>
          <li>In Search Console → <b>Sitemaps</b>, submit <code data-copy onclick="copyText('${h(seo.origin || '')}/sitemap.xml')">${h(seo.origin || '')}/sitemap.xml</code>.</li>
        </ol>
        <div data-inline-form><label style="flex:1">TXT value <input data-input id="gsc-token" value="${c.gscToken ? `google-site-verification=${h(c.gscToken)}` : ''}" style="width:100%"></label><button data-primary onclick="verifyEngine('google', this)">Show DNS record</button></div>
        <div data-verify="google"></div>
      </div>

      <div data-card is="e-stack" data-gap="sm">
        <div data-toolbar><h3 is="e-h" data-flex-grow>Bing Webmaster Tools</h3>${state(v.bing)}</div>
        <ol data-steps-list>
          <li>Open <a href="https://www.bing.com/webmasters/" target="_blank" rel="noopener">Bing Webmaster Tools</a>. Quickest: <b>Import from Google Search Console</b> once Google is verified (nothing else to do).</li>
          <li>Otherwise add the site and choose <b>DNS verification (CNAME)</b>: paste the code Bing shows (the part before <code>.${h(domain)}</code>) below.</li>
          <li>Submit the sitemap there too. Bing's index also feeds Copilot and DuckDuckGo.</li>
        </ol>
        <div data-inline-form><label style="flex:1">CNAME code <input data-input id="bing-token" value="${h(c.bingToken)}" style="width:100%"></label><button data-primary onclick="verifyEngine('bing', this)">Show DNS record</button></div>
        <div data-verify="bing"></div>
      </div>

      <div data-card is="e-stack" data-gap="sm">
        <h3 is="e-h">IndexNow</h3>
        <p data-font-size="sm" data-color="muted" style="margin:0">Tells Bing, Yandex, Seznam, Naver and Yep right away that pages changed. Google doesn't use IndexNow (it reads the sitemap).</p>
        ${c.indexnowKey ? `<div data-font-size="sm">Key <code>${h(c.indexnowKey)}</code>: its file is written with the SEO files (seo/root/${h(c.indexnowKey)}.txt). Deploy it before submitting.</div>
          <div data-inline-form>
            <button data-primary onclick="indexNow('all', this)">Submit all public pages</button>
            <label>Changed since commit <input data-input id="indexnow-since" placeholder="HEAD~5 or a sha"></label>
            <button data-ghost onclick="indexNow('changed', this)">Submit changed pages</button>
          </div>` : '<div><button data-primary onclick="indexNowKey()">Create IndexNow key</button></div>'}
        <div id="indexnow-result"></div>
      </div>
    </div>`
}

function runPrerender() {
  return runJob(seoUrl('/prerender'), { baseUrl: Shell.root.querySelector('#prerender-base').value.trim() }, async () => {
    await loadSeo()
    rendered.engines = false
    engines()
  })
}

function verifyEngine(engine, button) {
  return busy(button, async () => {
    const token = Shell.root.querySelector(engine === 'google' ? '#gsc-token' : '#bing-token').value.trim()
    if (!token) {
      showInfoToast('Paste the value first')
      return
    }
    const r = await apiOrToast('POST', seoUrl('/verify'), { engine, token })
    if (!r) return
    Shell.root.querySelector(`[data-verify="${engine}"]`).innerHTML = `
      <div data-notice="${r.found ? 'ok' : ''}" is="e-stack" data-gap="xs">
        <b>${r.found ? 'The record is visible: press Verify there.' : 'Add this record at DigitalOcean:'}</b>
        <span><a href="${h(r.where)}" target="_blank" rel="noopener">Networking → Domains → this domain</a> → type <b>${h(r.record.type)}</b></span>
        <span>Hostname: <code data-copy onclick="copyText('${quote(r.record.hostname)}')">${h(r.record.hostname)}</code></span>
        <span>${r.record.type === 'TXT' ? 'Value' : 'Is an alias of'}: <code data-copy onclick="copyText('${quote(r.record.value)}')">${h(r.record.value)}</code> · TTL ${r.record.ttl}</span>
        ${r.found ? '' : '<span data-font-size="sm" data-color="muted">Press the button again after adding it: new records usually show within minutes.</span>'}
      </div>`
    if (r.found) {
      showSuccessToast('Record found')
      await loadSeo()
    }
  })
}

async function indexNowKey() {
  if (await apiOrToast('POST', seoUrl('/indexnow/key'))) {
    showSuccessToast('Key created: write the SEO files (Sitemap and robots) and deploy', 6000)
    await loadSeo()
    engines()
  }
}

function indexNow(mode, button) {
  return busy(button, async () => {
    const body = { mode }
    if (mode === 'changed') {
      body.since = Shell.root.querySelector('#indexnow-since').value.trim()
      if (!body.since) {
        showInfoToast('Type a commit')
        return
      }
    }
    const r = await apiOrToast('POST', seoUrl('/indexnow/submit'), body)
    if (r) {
      Shell.root.querySelector('#indexnow-result').innerHTML = `<div data-notice="${r.status >= 200 && r.status < 300 ? 'ok' : 'warn'}" data-font-size="sm">${r.status || ''} ${h(r.message)} · ${r.urls.length} URL(s)<br><span data-mono>${r.urls.map(h).join('<br>')}</span></div>`
    }
  })
}

Object.assign(window, {
  openSeoTab, runSeoAudit, kwSelect, syncKeywords, connectGsc, addKeyword, updateKeyword, removeKeyword, loadIdeas,
  quickAdd, loadHead, copyToOg, insertJsonLd, previewHead, saveSitemap, saveSeoConfig, runPrerender, verifyEngine,
  indexNowKey, indexNow
})
