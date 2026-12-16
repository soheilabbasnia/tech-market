const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value) {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function formatPersianNumber(num) {
  const safe = Number.isFinite(Number(num)) ? Math.trunc(Number(num)) : 0;
  return toPersianDigits(safe.toLocaleString('en-US'));
}

export function formatToman(amount) {
  return `${formatPersianNumber(Math.max(0, amount))} تومان`;
}

export function formatPersianDate(isoString) {
  if (!isoString) return '—';
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return toPersianDigits(isoString);
  }
}
