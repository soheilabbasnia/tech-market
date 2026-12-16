const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function toPersianDigits(value) {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function toAsciiDigits(value) {
  return String(value).replace(/[۰-۹٠-٩]/g, (ch) => {
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx !== -1) return String(pIdx);
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    if (aIdx !== -1) return String(aIdx);
    return ch;
  });
}

export function formatCommaNumber(value) {
  const digits = toAsciiDigits(value).replace(/\D/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('en-US');
}

export function parseFormattedNumber(value) {
  const digits = toAsciiDigits(value).replace(/[^0-9-]/g, '');
  if (!digits || digits === '-') return NaN;
  return Number(digits);
}

export function attachThousandSeparator(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', () => {
    const raw = inputEl.value;
    const formatted = formatCommaNumber(raw);
    if (raw !== formatted) {
      inputEl.value = formatted;
    }
  });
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
