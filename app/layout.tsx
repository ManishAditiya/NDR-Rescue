import type { Metadata, Viewport } from 'next'
import { Schibsted_Grotesk } from 'next/font/google'
import './globals.css'

const grotesk = Schibsted_Grotesk({ subsets: ['latin', 'latin-ext'], variable: '--grotesk', display: 'swap' })
export const metadata: Metadata = { title: 'NDR Rescue', description: 'Rescues failed deliveries on chat and writes the outcome to the TMS.', robots: { index: false } }
export const viewport: Viewport = { width: 'device-width', initialScale: 1 }

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={grotesk.variable}><body>{children}</body></html>
}
