import { redirect } from 'next/navigation';

export default function ProcurementCashRedirectPage() {
  redirect('/admin/procurement?tab=cash');
}
