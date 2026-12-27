import type { Slot } from '../time'

export const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'] as const
export type Reason = (typeof REASONS)[number]

export interface Address { line1: string; landmark?: string | null; city: string; pincode: string }
export interface NdrEvent {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark: string; attempt_no: number
  attempted_at: string; payment_mode: string; cod_amount: number
  customer: { name: string; phone: string; preferred_language: string | null }
  address: Address
  items: { sku: string; name: string; qty: number }[]
  status?: string
}
export interface Shipment {
  awb: string; status: string; payment_mode: string; cod_amount?: number; address: Address
  next_attempt: { date: string; slot: Slot } | null; opted_out: boolean; payment_link?: string | null
  timeline?: { at: string; event: string; detail: string }[]
}
export interface NdrPage { data: NdrEvent[]; page: number; per_page: number; total: number; next_page: number | null }

export type WriteAction = 'address' | 'payment-mode' | 'reattempt' | 'rto' | 'opt-out'
