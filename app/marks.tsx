/** Line icons, 24-unit grid. */
const PATHS = {
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zm5 12l4.5 4.5',
  filter: 'M4 6h16M7 12h10M10 18h4', back: 'M15 5l-7 7 7 7', info: 'M4 5h16v14H4zM14.5 5v14', close: 'M6 6l12 12M18 6L6 18', phone: 'M6 3h3l2 5-2.5 2a12 12 0 005.5 5.5L16 13l5 2v3a3 3 0 01-3 3A15 15 0 013 6a3 3 0 013-3z', send: 'M5 12h14m-6-6l6 6-6 6', open: 'M13 5h6v6M19 5l-9 9M9 6H5v13h13v-4', plus: 'M12 5v14M5 12h14',
}
export const Icon = ({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={PATHS[name]} /></svg>

/** A parcel going round again: the product mark. */
export const Logo = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="7" fill="#c8371e" /><path d="M8 12l8-4 8 4v9l-8 4-8-4z" fill="#fff" /><path d="M8 12l8 4 8-4M16 16v9" stroke="#c8371e" strokeWidth="1.8" fill="none" strokeLinejoin="round" /></svg>
)

const CODE39: Record<string, string> = { 0: '101001101101', 1: '110100101011', 2: '101100101011', 3: '110110010101', 4: '101001101011', 5: '110100110101', 6: '101100110101', 7: '101001011011', 8: '110100101101', 9: '101100101101', A: '110101001011', B: '101101001011', C: '110110100101', D: '101011001011', E: '110101100101', F: '101101100101', G: '101010011011', H: '110101001101', I: '101101001101', J: '101011001101', K: '110101010011', L: '101101010011', M: '110110101001', N: '101011010011', O: '110101101001', P: '101101101001', Q: '101010110011', R: '110101011001', S: '101101011001', T: '101011011001', U: '110010101011', V: '100110101011', W: '110011010101', X: '100101101011', Y: '110010110101', Z: '100110110101', '-': '100101011011', '*': '100101101101' }
/** The AWB as a Code 39 barcode, as printed on the parcel. */
export function Barcode({ value }: { value: string }) {
  const bits = [...`*${value.toUpperCase()}*`].map((c) => CODE39[c] ?? '').join('0')
  return <svg viewBox={`0 0 ${bits.length} 10`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Barcode ${value}`}>{[...bits.matchAll(/1+/g)].map((m) => <rect key={m.index} x={m.index} width={m[0].length} height="10" />)}</svg>
}
