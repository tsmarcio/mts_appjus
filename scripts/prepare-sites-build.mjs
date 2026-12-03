import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'

await mkdir('dist/server', { recursive: true })
await mkdir('dist/.openai', { recursive: true })

await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json')

const assets = await readdir('dist/assets')
const cssFile = assets.find((file) => file.endsWith('.css'))
const jsFile = assets.find((file) => file.endsWith('.js'))
const html = await readFile('dist/index.html', 'utf8')
const css = cssFile ? await readFile(`dist/assets/${cssFile}`, 'utf8') : ''
const js = jsFile ? await readFile(`dist/assets/${jsFile}`, 'utf8') : ''
const logo = await readFile('dist/brand/mts-appjus-logo.png')
const favicon = await readFile('dist/favicon.svg', 'utf8')
const icons = await readFile('dist/icons.svg', 'utf8')
const pixQr = await readFile('dist/payments/pix-mtsappjus.svg', 'utf8')
const pixCopy = await readFile('dist/payments/pix-copia-e-cola.txt', 'utf8')
const training = await readFile('dist/docs/treinamento-usuario-whatsapp.txt', 'utf8')
const fontLicense = await readFile('src/dashboard-assets/manrope-OFL.txt', 'utf8')
const scriptTagPattern = new RegExp('<script type="module"[^>]+src="/assets/[^"]+"></script>')
const styleTagPattern = new RegExp('<link rel="stylesheet"[^>]+href="/assets/[^"]+">')

const safeJs = js.replaceAll('</script', '<\\/script')
const safeCss = css.replaceAll('</style', '<\\/style')
const textAssets = {
  '/favicon.svg': {
    content: favicon,
    contentType: 'image/svg+xml; charset=utf-8',
  },
  '/icons.svg': {
    content: icons,
    contentType: 'image/svg+xml; charset=utf-8',
  },
  '/payments/pix-mtsappjus.svg': {
    content: pixQr,
    contentType: 'image/svg+xml; charset=utf-8',
  },
  '/payments/pix-copia-e-cola.txt': {
    content: pixCopy,
    contentType: 'text/plain; charset=utf-8',
  },
  '/docs/treinamento-usuario-whatsapp.txt': {
    content: training,
    contentType: 'text/plain; charset=utf-8',
  },
  '/licenses/manrope.txt': {
    content: fontLicense,
    contentType: 'text/plain; charset=utf-8',
  },
}

const binaryTypes = {
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

const binaryAssets = {
  '/brand/mts-appjus-logo.png': { base64: logo.toString('base64'), contentType: binaryTypes['.png'] },
}

for (const file of assets) {
  const contentType = binaryTypes[extname(file)]
  if (contentType) {
    const content = await readFile(`dist/assets/${file}`)
    binaryAssets[`/assets/${file}`] = { base64: content.toString('base64'), contentType }
  }
}

if (jsFile) {
  textAssets[`/assets/${jsFile}`] = {
    content: js,
    contentType: 'application/javascript; charset=utf-8',
  }
}

if (cssFile) {
  textAssets[`/assets/${cssFile}`] = {
    content: css,
    contentType: 'text/css; charset=utf-8',
  }
}

const inlinedHtml = html
  .replace(scriptTagPattern, () => `<script type="module">${safeJs}</script>`)
  .replace(styleTagPattern, () => `<style>${safeCss}</style>`)

const server = `const html = ${JSON.stringify(inlinedHtml)}
const textAssets = ${JSON.stringify(textAssets)}
const binaryAssets = ${JSON.stringify(binaryAssets)}

function base64ToBytes(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function cleanEnvValue(value) {
  return String(value || '').replace(/^\\uFEFF/, '').trim()
}

async function databaseHealth(env) {
  const url = cleanEnvValue(env.VITE_SUPABASE_URL || env.SUPABASE_URL)
  const key = cleanEnvValue(env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY)
  if (!url || !key) return false
  try {
    const response = await fetch(new URL('/rest/v1/rpc/app_database_health', url), {
      method: 'POST',
      headers: { apikey: key, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5000),
    })
    return response.ok && await response.json() === true
  } catch {
    return false
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/healthz') {
      if (request.method !== 'GET') return new Response(null, { status: 405, headers: { allow: 'GET' } })
      const healthy = await databaseHealth(env)
      return Response.json({ database: healthy ? 'available' : 'unavailable' }, {
        status: healthy ? 200 : 503,
        headers: { 'cache-control': 'no-store' },
      })
    }
    const textAsset = textAssets[url.pathname]

    if (textAsset) {
      return new Response(textAsset.content, {
        headers: {
          'content-type': textAsset.contentType,
          'cache-control': 'public, max-age=31536000, immutable',
        },
      })
    }

    const binaryAsset = binaryAssets[url.pathname]
    if (binaryAsset) {
      return new Response(base64ToBytes(binaryAsset.base64), {
        headers: {
          'content-type': binaryAsset.contentType,
          'cache-control': 'public, max-age=31536000, immutable',
        },
      })
    }

    const supabaseUrl = cleanEnvValue(env.VITE_SUPABASE_URL || env.SUPABASE_URL)
    const supabaseAnonKey = cleanEnvValue(env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY)
    const runtimeConfigScript = '<script>window.__MTS_APPJUS_CONFIG__=' + JSON.stringify({
      supabaseUrl,
      supabaseAnonKey,
    }) + '</script>'
    const responseHtml = html.replace('</head>', runtimeConfigScript + '</head>')

    return new Response(request.method === 'HEAD' ? null : responseHtml, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-mts-appjus': 'app',
      },
    })
  },
}
`

await writeFile('dist/server/index.js', server)
await writeFile('dist/index.js', server)
