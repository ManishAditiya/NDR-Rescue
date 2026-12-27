/** Writes .env.local with fresh random secrets and a new sandbox key. Prints no secret. Usage: npm run setup */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'

async function main() {
  if (fs.existsSync('.env.local')) { console.log('.env.local already exists. Nothing changed.'); return }
  const base = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net'
  let key = ''
  for (let i = 0; i < 6 && !key; i++) {
    const res = await fetch(`${base}/v1/sandbox/tenants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"ndr-rescue-dev"}' })
    if (res.ok) key = (await res.json()).api_key
    else await new Promise((r) => setTimeout(r, 500 * 2 ** i))
  }
  if (!key) throw new Error('The sandbox did not return a key. Try again.')
  let env = fs.readFileSync('.env.example', 'utf8').replace(/^TMS_API_KEY=.*$/m, `TMS_API_KEY=${key}`)
  for (const name of ['APP_SECRET', 'CRON_SECRET', 'WEBHOOK_SECRET']) env = env.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${randomBytes(32).toString('hex')}`)
  fs.writeFileSync('.env.local', env, { mode: 0o600 })
  console.log('Wrote .env.local with a new sandbox key and random secrets.')
}
main().catch((e) => { console.error(e.message); process.exit(1) })
