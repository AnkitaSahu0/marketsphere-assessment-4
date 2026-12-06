export function formatMoney(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format((cents || 0) / 100);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'delivered':
    case 'captured':
    case 'paid':
    case 'processed':
    case 'committed':
    case 'completed':
      return 'bg-sage-soft text-sage border-sage/20';
    case 'pending':
    case 'under_review':
    case 'awaiting_payment':
    case 'processing':
    case 'requested':
    case 'active':
    case 'partially_shipped':
    case 'in_transit':
      return 'bg-ochre-soft text-ochre border-ochre/20';
    case 'rejected':
    case 'suspended':
    case 'cancelled':
    case 'refunded':
    case 'failed':
    case 'expired':
    case 'dead_letter':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-stone text-ink-muted border-hairline';
  }
}

export function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}
