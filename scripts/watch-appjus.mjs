async function checkApplication(url) {
  const origin = new URL(url)
  try {
    const site = await fetch(origin, { method: 'HEAD', signal: AbortSignal.timeout(7000) })
    if (!site.ok || site.headers.get('x-mts-appjus') !== 'app') return 'site'
  } catch {
    return 'site'
  }
  try {
    const database = await fetch(new URL('/healthz', origin), { signal: AbortSignal.timeout(8000) })
    if (!database.ok || (await database.json()).database !== 'available') return 'database'
  } catch {
    return 'database'
  }
}

export default {
  async scheduled(_event, env) {
    if (!await checkApplication(env.APP_URL)) return
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const failed = await checkApplication(env.APP_URL)
    if (failed === 'site') throw new Error('MTS AppJus: site indisponível após duas verificações.')
    if (failed === 'database') throw new Error('MTS AppJus: banco de dados indisponível após duas verificações.')
  },
}
