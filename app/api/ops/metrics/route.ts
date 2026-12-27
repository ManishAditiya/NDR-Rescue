import { handle, json, requireOps } from '@/lib/http'
import { metrics } from '@/lib/metrics'

export const GET = (req: Request) => handle(async () => {
  await requireOps()
  const source = new URL(req.url).searchParams.get('source')
  return json(await metrics(['live', 'demo', 'eval'].includes(source ?? '') ? source : null))
})
