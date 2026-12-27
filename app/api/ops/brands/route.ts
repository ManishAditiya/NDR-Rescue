import { DEFAULT_BRAND, parseBrandConfig, saveBrandConfig } from '@/lib/brand'
import { ApiError } from '@/lib/conversations'
import { q } from '@/lib/db'
import { handle, json, readJson, requireOps } from '@/lib/http'

export const GET = () => handle(async () => {
  await requireOps()
  const rows = await q<{ brand: string; config: unknown }>(
    `SELECT b.brand, c.config FROM (SELECT DISTINCT brand FROM ndr_events UNION SELECT DISTINCT brand FROM conversations UNION SELECT brand FROM brand_configs) b
     LEFT JOIN brand_configs c USING (brand) ORDER BY b.brand`)
  return json(rows.map((r) => ({ brand: r.brand, config: r.config ? parseBrandConfig(r.config) : DEFAULT_BRAND })))
})
export const PUT = (req: Request) => handle(async () => {
  await requireOps()
  const { brand, config } = await readJson(req)
  if (typeof brand !== 'string' || !brand || brand.length > 80) throw new ApiError(400, 'brand is required')
  return json({ brand, config: await saveBrandConfig(brand, config) })
})
