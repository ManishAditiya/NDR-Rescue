/** Points the TMS webhook at a deployed app. Usage: npm run webhook -- https://your-app.vercel.app */
import fs from 'node:fs'

async function main() {
  if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local')
  const app = process.argv[2]?.replace(/\/$/, '')
  if (!app?.startsWith('https://')) throw new Error('Give the public https address of the app')
  // Must be the values the deployed app uses, or it will refuse the events.
  const { TMS_API_KEY: key, WEBHOOK_SECRET: secret } = process.env
  if (!key || !secret) throw new Error('TMS_API_KEY and WEBHOOK_SECRET must be set')
  const { TmsClient } = await import('../lib/tms/client')
  const { closeDb } = await import('../lib/db')
  await new TmsClient(key).registerWebhook(`${app}/api/webhooks/tms/${secret}`)
  console.log(`Webhook registered for ${app}`)
  await closeDb()
}
main().catch((e) => { console.error(e.message); process.exit(1) })
