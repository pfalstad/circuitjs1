import { configDefaults, defineConfig, type Plugin } from 'vitest/config'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CodeSplittingNameFunction } from 'rolldown'

const mimeTypes: Record<string, string> = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
}

// Serves the legacy war/ pages (index.html, e-*.html, and friends) during
// `npm run dev`, without copying them into ts/. Files that ts/ already has
// (circuitjs.html, about.html, etc.) are always served from ts/ instead —
// this only fills in the gaps. A bare "/" is treated as "/index.html", so
// the dev server's landing page is the same one used in production.
function serveWarDir(): Plugin {
  const tsRoot = path.dirname(fileURLToPath(import.meta.url))
  const warDir = path.resolve(tsRoot, '../war')
  return {
    name: 'serve-war-dir',
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url || req.method !== 'GET') return next()
        let urlPath = decodeURIComponent(req.url.split('?')[0]!)
        if (urlPath === '/') urlPath = '/index.html'
        const filePath = path.join(warDir, urlPath)
        if (!filePath.startsWith(warDir)) return next()
        if (fs.existsSync(path.join(tsRoot, urlPath)) || fs.existsSync(path.join(tsRoot, 'public', urlPath))) return next()
        fs.stat(filePath, (err: NodeJS.ErrnoException | null, stat: fs.Stats) => {
          if (err || !stat.isFile()) return next()
          res.setHeader('Content-Type', mimeTypes[path.extname(filePath)] ?? 'application/octet-stream')
          fs.createReadStream(filePath).pipe(res)
        })
      })
    }
  }
}

// Serves the regression test circuits (../auto-tests, and ../tests that they're made
// from) at /auto-tests/ and /tests/, in the dev server and `vite preview`, for TestManager
function serveTestDirs(): Plugin {
  const tsRoot = path.dirname(fileURLToPath(import.meta.url))
  const dirs: Record<string, string> = {
    '/auto-tests/': path.resolve(tsRoot, '../auto-tests'),
    '/tests/': path.resolve(tsRoot, '../tests'),
  }
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || req.method !== 'GET') return next()
    const urlPath = decodeURIComponent(req.url.split('?')[0]!)
    const prefix = Object.keys(dirs).find(p => urlPath.startsWith(p))
    if (!prefix) return next()
    const dir = dirs[prefix]!
    const filePath = path.join(dir, urlPath.slice(prefix.length))
    if (!filePath.startsWith(dir + path.sep)) return next()
    fs.stat(filePath, (err: NodeJS.ErrnoException | null, stat: fs.Stats) => {
      if (err || !stat.isFile()) return next()
      res.setHeader('Content-Type', 'text/plain')
      res.setHeader('Cache-Control', 'no-store')
      fs.createReadStream(filePath).pipe(res)
    })
  }
  return {
    name: 'serve-test-dirs',
    configureServer(server) { server.middlewares.use(middleware) },
    configurePreviewServer(server) { server.middlewares.use(middleware) },
  }
}

// Assets directory name, relative to build.outDir. The compiled JS/CSS bundle
// and the circuits/, locale/, and images/ resources all land here together
// (mirroring GWT's per-module output directory, e.g. war/circuitjs1/) so that
// ModuleBase.ts's runtime lookup of its own script URL finds them as
// siblings. This directory can be freely renamed at deploy time (e.g. to a
// per-version name like circuitjs81/) without touching any code, since
// nothing in the app hardcodes this name.
const assetsDir = 'circuitjs'

// After the normal build, copies circuits/, locale/, images/, setuplist.txt,
// and font/ (the last one nested under ts/public/circuitjs/ already, since
// it's referenced via hardcoded "circuitjs/font/..." hrefs in circuitjs.html
// and about.html rather than ModuleBase-relative JS code) from ts/public/
// into dist/<assetsDir>/, instead of Vite's default publicDir copy to dist
// root, so they sit alongside the JS/CSS bundle.
function copyPublicAssets(): Plugin {
  const tsRoot = path.dirname(fileURLToPath(import.meta.url))
  const publicDir = path.join(tsRoot, 'public')
  return {
    name: 'copy-public-assets',
    apply: 'build',
    closeBundle() {
      const nested = path.join(tsRoot, 'dist', assetsDir)
      for (const name of ['circuits', 'locale', 'images']) {
        fs.cpSync(path.join(publicDir, name), path.join(nested, name), { recursive: true })
      }
      fs.cpSync(path.join(publicDir, 'circuitjs', 'font'), path.join(nested, 'font'), { recursive: true })
      fs.cpSync(path.join(publicDir, 'setuplist.txt'), path.join(nested, 'setuplist.txt'))
      // Help pages linked from edit dialogs by relative URL (e.g.
      // "customlogic.html"), so they sit next to circuitjs.html.
      const pages = ['iframe.html', 'jsinterface.html', 'jsinterface-2dscope.html',
        'jsinterface-phase-signal.html', 'circuitjs/about.html',
        'customlogic.html', 'customfunction.html', 'customtransformer.html',
        'diodecalc.html', 'subcircuits.html',
        'doc/subcircuit-pins1.png', 'doc/subcircuit-pins2.png']
      for (const page of pages) {
        fs.cpSync(path.join(tsRoot, page), path.join(tsRoot, 'dist', page))
      }
      // mobile: the icons that mobile/manifest.webmanifest names (Vite copies the
      // manifest itself, but not what's in it)
      for (const f of ['icon-192.png', 'icon-512.png'])
        fs.cpSync(path.join(tsRoot, 'mobile', f), path.join(tsRoot, 'dist', 'mobile', f))
    }
  }
}

// Puts everything the startup code imports statically (following imports
// from main.ts) into one chunk. Otherwise rolldown gives each startup module
// that a lazy chunk also imports its own chunk, so startup loads dozens of
// files. main.ts itself stays in the entry chunk: it awaits CirSim.init() at
// top level, which loads element chunks that import from the startup chunk,
// and they'd wait forever for a chunk still waiting on them.
function startupChunk(): CodeSplittingNameFunction {
  const tsRoot = path.dirname(fileURLToPath(import.meta.url))
  let startup: Set<string> | null = null
  return (id, ctx) => {
    if (startup == null) {
      const found = new Set<string>()
      const visit = (m: string) => {
        if (found.has(m))
          return
        found.add(m)
        ctx.getModuleInfo(m)?.importedIds.forEach(visit)
      }
      const main = path.join(tsRoot, 'main.ts')
      visit(main)
      found.delete(main)
      startup = found
    }
    return startup.has(id) ? 'circuitjs' : null
  }
}

export default defineConfig({
  base: './',
  plugins: [serveWarDir(), serveTestDirs(), copyPublicAssets()],
  server: {
    port: 5173,
    host: true,
    open: true
  },
  build: {
    assetsDir,
    copyPublicDir: false,
    rolldownOptions: {
      // circuitjs.html is the only page with app code. The other static
      // pages are copied by copyPublicAssets().
      input: {
        circuitjs: 'circuitjs.html',
        // mobile: the touch UI (mobile.html, mobile-main.ts, mobile/)
        mobile: 'mobile.html',
      },
      output: {
        // Startup code is all imported statically, so it lands in the main
        // chunk. Only what's loaded on demand with import() is split off:
        // the KiCad and SPICE exporters, ZipWriter, and the element classes
        // registerElements.ts loads lazily.
        codeSplitting: {
          groups: [{ name: startupChunk() }],
        },
        // Several element classes look up their own class name at runtime
        // (CircuitElm.getClassName() uses this.constructor.name) to resolve
        // types via ElementFactory. Minifying away class names breaks that.
        minify: {
          mangle: {
            keepNames: { class: true, function: true }
          }
        }
      }
    }
  },
  test: {
    // Several digital-optimization regression tests run real circuits out
    // to millions of ticks (comparing against an always-correct baseline)
    // and legitimately take longer than vitest's 5000ms default.
    testTimeout: 60000,
    // the UI tests are run by Playwright (npm run test:ui), not vitest
    exclude: [...configDefaults.exclude, 'ui-tests/**'],
  }
})
