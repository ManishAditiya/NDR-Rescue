import { LANGS, type Lang } from './agent/text'
import { one, q } from './db'

export interface BrandConfig {
  tone: 'friendly' | 'formal'
  languages: Lang[]
  fallbackLanguage: Lang
  allow: { reattempt: boolean; address: boolean; prepaid: boolean; rto: boolean }
}
export const DEFAULT_BRAND: BrandConfig = {
  tone: 'friendly', languages: [...LANGS], fallbackLanguage: 'en',
  allow: { reattempt: true, address: true, prepaid: true, rto: true },
}

/** Accepts only known fields and values, so a bad edit in the console cannot break the agent. */
export function parseBrandConfig(input: any): BrandConfig {
  const languages = LANGS.filter((l) => Array.isArray(input?.languages) && input.languages.includes(l))
  const langs = languages.length ? languages : DEFAULT_BRAND.languages
  const allow = Object.fromEntries(
    Object.keys(DEFAULT_BRAND.allow).map((k) => [k, typeof input?.allow?.[k] === 'boolean' ? input.allow[k] : true]),
  ) as BrandConfig['allow']
  return {
    tone: input?.tone === 'formal' ? 'formal' : 'friendly', languages: langs, allow,
    fallbackLanguage: langs.includes(input?.fallbackLanguage) ? input.fallbackLanguage : langs[0],
  }
}

export async function brandConfig(brand: string): Promise<BrandConfig> {
  const row = await one<{ config: unknown }>('SELECT config FROM brand_configs WHERE brand = $1', [brand])
  return row ? parseBrandConfig(row.config) : DEFAULT_BRAND
}
export async function saveBrandConfig(brand: string, input: unknown) {
  const config = parseBrandConfig(input)
  await q(`INSERT INTO brand_configs (brand, config) VALUES ($1, $2::jsonb)
           ON CONFLICT (brand) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`, [brand, JSON.stringify(config)])
  return config
}
