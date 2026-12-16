const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

/**
 * Forces RTL base direction in Telegram messages & inline buttons using RLM (\u200F) at both ends.
 */
export function rtl(text: string): string {
  return `\u200F${text}\u200F`;
}

/**
 * Isolates a mixed Persian/English segment in RTL context using RLE (\u202B) ... PDF (\u202C).
 */
export function rtlIsolate(text: string): string {
  return `\u202B${text}\u202C`;
}

export function formatToman(amount: number): string {
  const formatted = Math.max(0, Math.trunc(amount)).toLocaleString('en-US');
  return `${toPersianDigits(formatted)} تومان`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateOrderCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = 'TM-';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i]! % alphabet.length];
  }
  return code;
}
