import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { verifyAdminSession } from '@/lib/auth'
import StatisticsClient from './StatisticsClient'

export const dynamic = 'force-dynamic'

export default function StatisticsPage() {
  const request = new Request('https://admin.local', { headers: headers() })
  if (!verifyAdminSession(request)) redirect('/admin?next=statistiques')
  return <StatisticsClient />
}
