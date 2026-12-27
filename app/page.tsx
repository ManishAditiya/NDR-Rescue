import Link from 'next/link'
import { Barcode, Logo } from './marks'

export default function Home() {
  return (
    <main className="front">
      <section className="say">
        <span className="mark"><Logo /> NDR Rescue</span>
        <h1>A failed delivery, fixed in one chat</h1>
        <p className="muted">The agent messages the customer in their language, agrees what to change, and writes it to the Dellivery TMS. The ops desk can watch every chat and take over.</p>
        <div className="row"><Link className="btn primary" href="/ops">Open the ops console</Link></div>
        <p className="muted" style={{ fontSize: 14 }}>To try the customer side, choose “New test chat” in the console and open its customer view.</p>
      </section>
      <section className="show" aria-label="Sample shipment">
        <div className="label">
          <div className="code"><Barcode value="SAMPLE-0001" /><b style={{ letterSpacing: '.08em' }}>SAMPLE-0001</b></div>
          <div><small>First attempt</small><b>Failed, nobody answered the door</b></div>
          <div><small>Customer replied</small><b>“Kal shaam ko bhej do”</b></div>
          <div className="done"><small>Re-attempt booked in the TMS</small><b>Tomorrow, evening</b></div>
        </div>
      </section>
    </main>
  )
}
