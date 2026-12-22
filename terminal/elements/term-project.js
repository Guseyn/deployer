/**
 * <term-project>
 *   <template> …the project's pages: sidebar, head, env tabs, the page… </template>
 *   <template data-no-env> …shown instead of [data-needs-env] parts when the project has no environment… </template>
 * </term-project>
 *
 * Loads the project of ?id= and its environments, picks the environment
 * (?env=, else the one last used for this project, else the first), and then
 * puts its first template's content in place, where EHTML activates it. The
 * content reads the data as globals, like urlParams:
 *
 *   project   GET /api/projects/:id
 *   envs      GET /api/projects/:id/envs
 *   env       the selected one of envs, or null (urlParams.env is set to its id)
 *
 * reload() loads everything again (after a rename, a new environment…).
 */
class TermProject extends HTMLElement {
  #template = null
  #noEnv = null

  connectedCallback() {
    if (this.#template) {
      return
    }
    this.#template = this.querySelector(':scope > template:not([data-no-env])')
    this.#noEnv = this.querySelector(':scope > template[data-no-env]')
    this.reload()
  }

  async reload() {
    const id = window.urlParams.id
    try {
      const [project, envs] = await Promise.all([
        this.#get(`/api/projects/${encodeURIComponent(id)}`),
        this.#get(`/api/projects/${encodeURIComponent(id)}/envs`)
      ])
      const key = `deployer:env:${project.id}`
      const wanted = window.urlParams.env || localStorage.getItem(key)
      const env = envs.find(e => String(e.id) === String(wanted)) || envs[0] || null
      if (env) {
        localStorage.setItem(key, String(env.id))
        window.urlParams.env = String(env.id)
        history.replaceState(history.state, '', window.projectUrl(location.pathname.replace(/^\/project\//, ''), env.id))
      }
      Object.assign(window, { project, envs, env })
      this.#render()
      const title = this.querySelector('[data-title]')
      document.title = `${title ? title.textContent.trim() + ' · ' : ''}${project.name} · deployer`
    } catch (error) {
      this.innerHTML = '<p data-notice="error"></p>'
      this.firstChild.textContent = `${error.message} · `
      const link = document.createElement('a')
      link.href = '/'
      link.textContent = 'All projects'
      this.firstChild.append(link)
    }
  }

  #render() {
    const content = this.#template.content.cloneNode(true)
    if (!window.env && this.#noEnv) {
      for (const part of content.querySelectorAll('[data-needs-env]')) {
        part.replaceWith(this.#noEnv.content.cloneNode(true))
      }
    }
    for (const child of [...this.childNodes]) {
      if (child !== this.#template && child !== this.#noEnv) {
        child.remove()
      }
    }
    this.append(content)
  }

  async #get(url) {
    const response = await fetch(new URL(url, document.baseURI))
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(body.error || `${url} failed (${response.status})`)
    }
    return body
  }
}

customElements.define('term-project', TermProject)
