// Same naming as the generated seoRoutes.js / prerender.mjs: "/" → index, /html/a/b.html → html__a__b
export function snapshotName(url) {
  return url === '/' ? 'index' : url.replace(/^\//, '').replace(/\.html$/, '').replace(/\//g, '__')
}
