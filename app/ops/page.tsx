import { config } from '@/lib/config'
import { isOps } from '@/lib/http'
import Console from './console'
import Login from './login'

export const dynamic = 'force-dynamic'

export default async function Page() {
  if (await isOps()) return <Console />
  return <Login configured={!!config.opsPassword} />
}
