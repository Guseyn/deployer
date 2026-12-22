import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'

/**
 * <term-app data-pages="terminal/html">
 *   …chrome…
 *   <main data-page></main>
 * </term-app>
 *
 * The terminal app's root. It owns navigation: every navigation the document
 * makes (links, EHTML's redirect/reload actions, history.back()) is
 * intercepted and the page for the URL is put into [data-page], where EHTML
 * activates it. URL paths map to files under data-pages:
 *
 *   /                         → index.html
 *   /project/setup?id=1       → project/setup.html   (window.urlParams = { id: '1' })
 *
 * A page can sit in a layout, the way EHTML's e-wrapper places content into
 * a shared template: a page file that is one
 *
 *   <template data-layout="project/layout"> …page… </template>
 *
 * is put where the layout file has <term-slot></term-slot>. Layouts nest.
 *
 * Focus is never lost: when it falls to <body> (a new page whose content
 * EHTML renders after its data arrives, or content replaced by a reload) and
 * no dialog is open, the page's [data-autofocus] element, or else its first
 * focusable one, takes it. A [data-autofocus] element that EHTML renders
 * later still takes it from such a fallback, until the user moves focus.
 *
 * Links with data-match="<regexp>" get data-selected="true|false" from the
 * current path on every page load (the top bar's "you are here").
 *
 * Links to other origins open in the system browser. quit() fires
 * `term:quit` on window, which the host answers by restoring the terminal.
 */
class TermApp extends HTMLElement {
  #root = null
  #page = null
  #fallbackFocus = null

  connectedCallback() {
    if (this.#root) {
      return
    }
    this.#root = path.resolve(this.getAttribute('data-pages') || 'terminal/html')
    this.#page = this.querySelector('[data-page]') || this
    window.navigation.addEventListener('navigate', event => this.#onNavigate(event))
    new MutationObserver(() => this.#keepFocus()).observe(this.#page, { childList: true, subtree: true })
    this.#load(new URL(location.href))
  }

  quit() {
    window.dispatchEvent(new CustomEvent('term:quit'))
  }

  #onNavigate(event) {
    const url = new URL(event.destination.url)
    if (url.origin !== location.origin) {
      event.preventDefault()
      execFile('open', [url.href], () => {})
      window.toast && window.toast('info', `Opened ${url.host} in your browser`, 3)
      return
    }
    if (event.hashChange || !event.canIntercept) {
      return
    }
    // history.pushState/replaceState only change the URL (a page keeping it
    // in step with what it shows): nothing to load.
    if (event.destination.sameDocument && event.navigationType !== 'traverse' && event.navigationType !== 'reload') {
      return
    }
    event.intercept({ handler: () => this.#load(url) })
  }

  async #load(url) {
    const name = url.pathname === '/' ? 'index' : url.pathname.replace(/^\/+|\/+$/g, '').replace(/\.html$/, '')
    const file = path.join(this.#root, `${name}.html`)
    let html
    try {
      if (!file.startsWith(this.#root + path.sep)) {
        throw new Error('outside the pages folder')
      }
      html = await fs.readFile(file, 'utf8')
    } catch {
      html = `<section data-not-found><h1>Not found</h1><p>No page for ${url.pathname}. <a href="/">Back to projects</a></p></section>`
    }
    html = await this.#withLayout(html)
    window.urlParams = Object.fromEntries(url.searchParams)
    this.#page.innerHTML = html
    this.#page.scrollTop = 0
    for (const link of this.querySelectorAll('a[data-match]')) {
      link.setAttribute('data-selected', String(new RegExp(link.getAttribute('data-match')).test(url.pathname)))
    }
    const title = this.#page.querySelector('[data-title]')
    document.title = title ? `${title.textContent.trim()} · deployer` : 'deployer'
    this.#keepFocus()
  }

  async #withLayout(html) {
    // comments may come before the template (a note on what the page or layout is)
    const match = html.match(/^(?:\s*<!--[\s\S]*?-->)*\s*<template data-layout="([\w/-]+)">([\s\S]*)<\/template>\s*$/)
    if (!match) {
      return html
    }
    const file = path.join(this.#root, `${match[1]}.html`)
    if (!file.startsWith(this.#root + path.sep)) {
      return match[2]
    }
    const layout = await fs.readFile(file, 'utf8')
    // a layout can sit in a layout too (project/seo-layout in project/layout)
    return this.#withLayout(layout.replace('<term-slot></term-slot>', () => match[2]))
  }

  #keepFocus() {
    if (document.querySelector('dialog[open]')) {
      return
    }
    const active = document.activeElement
    const lost = !active || active === document.body || active === document.documentElement
    const preferred = this.#page.querySelector('[data-autofocus]')
    if (!lost && !(preferred && active === this.#fallbackFocus)) {
      return
    }
    const target = preferred || this.#page.querySelector('a[href], button:not([disabled]), input, select, textarea')
    if (target && target !== active) {
      target.focus()
      this.#fallbackFocus = preferred ? null : target
    }
  }
}

customElements.define('term-app', TermApp)
