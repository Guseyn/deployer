// A navigation timing entry, which EHTML's e-json reads
// (performance.getEntriesByType('navigation')[0].type) and Node has not.
// The document is navigated by <term-app> without reloading the process, so
// it is always a "navigate".
export default function installNavigationTiming() {
  const getEntriesByType = performance.getEntriesByType.bind(performance)
  performance.getEntriesByType = function (type) {
    if (type === 'navigation') {
      return [{ name: location.href, entryType: 'navigation', type: 'navigate', startTime: 0, duration: 0 }]
    }
    return getEntriesByType(type)
  }
}
