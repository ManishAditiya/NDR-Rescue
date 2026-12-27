import CustomerChat from './chat'
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <CustomerChat id={(await params).id} /> }
