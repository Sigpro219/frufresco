import { redirect } from 'next/navigation';

export default function ProcurementTreasuryRedirectPage() {
  redirect('/admin/procurement?tab=cash');
}
