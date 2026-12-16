import { redirect } from 'next/navigation';

export default function ProcurementExpensesRedirectPage() {
  redirect('/admin/procurement?tab=services');
}
