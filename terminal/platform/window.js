// In a browser the window is the global object: `window.x = 1` makes a global
// `x`, and `self.Object`, `window.Map` etc. are the JS built-ins. TermDOM's
// window is a separate object, so after installGlobals() (which mirrors every
// window member onto globalThis) we make globalThis play the window, as
// EHTML, e-ui and their polyfills expect.
export default function installWindow() {
  for (const name of ['window', 'self', 'globalThis']) {
    Object.defineProperty(globalThis, name, { value: globalThis, configurable: true, writable: true })
  }
}
