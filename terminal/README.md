# Deployer in the terminal

```sh
npm run terminal
```

The same EHTML + e-ui app, rendered in the terminal by [TermDOM](https://github.com/bikeshaving/termdom)
(vendored in `termdom/`, updated with `npm run termdom:update`). It talks to the same API as the
browser app: it uses a server that already runs (`npm start`), or starts one (its output goes to
`data/terminal-server.log`). On quit the server is stopped either way (Ctrl-C to its process group, then
forced after 5 s), so no old server is left running old code. If nothing listens on the port anymore, it starts one
again. Errors of the pages go to `data/terminal-errors.log`, not over the screen.

Keys: arrows or `tab`/`shift+tab` move (up/down stay in the project sidebar or out of it: `←`/`→` cross),
`enter` opens or runs, `space` expands or collapses a row (remote scripts), `esc`/`backspace` close the open dialog or go back a page,
`1`-`9` open a project's sections (setup, remote scripts, logs, PostgreSQL DB, SQLite DB, processes, certificate, SEO, libraries),
`r` reloads the page, `q` (or `ctrl+c`) quits.

Copying: select text with the mouse (drag, or double-click a word); it is copied when you release.

Pages: projects, and per project the sidebar sections above (SEO is its setup checklist: each step
checks itself and has one action that does the work), plus libraries (all projects) and settings.

## How it fits together

| | |
| --- | --- |
| `main.js` | Boot only: server, TermDOM, platform, imports, `html/shell.html`. |
| `platform/` | What a browser has and TermDOM doesn't. `installGlobals()` makes TermDOM's window members global. `window.js` makes `globalThis` the window. `xhr.js` and `event-source.js` provide `XMLHttpRequest` (EHTML's `ajax.js`) and `EventSource` (`e-sse`, job logs) over fetch. `performance.js` adds a navigation entry (`e-json`). `storage.js` adds a file-backed `localStorage`. `tls.js` trusts the local self-signed certificate. |
| `is="…"` | `<template is="e-if">`, `<form is="e-form">`, `<dialog is="e-dialog">`, …: TermDOM only implements autonomous custom elements, so EHTML's own bundled polyfill upgrades them. That needs `platform/window.js`, because the polyfill reads built-ins such as `self.Object`. It also needs EHTML ≥ the version whose observer watches `document` rather than `<body>`. |
| `elements/` | All app logic, as custom elements. `term-app` handles navigation, URL → `html/<path>.html` (a page can sit in a layout: `<template data-layout="project/layout">`; layouts nest), and focus. `term-project` loads a project and its environments, picks the environment, and stamps the project layout (sidebar, head, env tabs, `+ env`). `term-review` is the diff review every file generator goes through. `term-auto-refresh` re-runs an action while its checkbox is on. `term-job-log` streams job logs. `term-toast` is e-ui's `e-toast` as a popover, so it shows above dialogs. `term-arrows` moves focus with the arrow keys by position on screen. `term-back` makes Esc/Backspace close the open dialog, or else go back. `term-details-keys` makes Space open and close a `<details>`. `term-copy` copies the mouse selection on release. `term-spinner` is a loading spinner that EHTML shows and hides through `data-ajax-icon`. |
| `actions.js` | Globals for EHTML action strings (`responseOk`, `toast`, `openJob`, `followJob`, `retrigger`, `closeDialogOf`, `reviewChanges`, `planAndWrite`, `projectUrl`, `quit`, …) plus the formatting helpers the browser app has (`timeAgo`, `formatBytes`…), registered the way EHTML registers its own. |
| `html/` | The pages: declarative EHTML (`e-json`, `e-reusable`, `e-for-each`, `e-if`, `e-form`, `e-form-dynamic-value`, `e-select`) and e-ui (`e-dialog`, `e-confirm`, `e-kbd`). Requests go through `e-form`; a flow with a review in the middle uses two buttons of one form (preview, then the real request after the review). Note: an EHTML `${…}` expression ends at the first `}`, so no object literals inside one. |
| `css/terminal.css` | 1px = 1ch = one cell. Uses the terminal's 16 colors. `Highlight`/`HighlightText` render as reverse video. |

Vendored EHTML and e-ui are never edited for the terminal. Where one doesn't fit, it is extended
(`term-toast`) or gets a `term-*` element.

## Not in the terminal yet

- "Choose in Finder…" (adding a project, env file, script file): type the path instead.
- Social previews are text only (no images).
