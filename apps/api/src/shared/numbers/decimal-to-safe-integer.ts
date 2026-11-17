export function decimalToSafeInteger(value: string | undefined, message: string): number {
  if (value === undefined) return 0;
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) throw new Error(message);
  const sign = match[1] === '-' ? -1n : 1n;
  const fraction = match[3] ?? '';
  const digits = `${match[2]}${fraction}`;
  if (!/[1-9]/.test(digits)) return 0;
  const exponent = Number(match[4] ?? '0');
  if (!Number.isSafeInteger(exponent)) throw new Error(message);
  const scale = fraction.length - exponent;
  let integerDigits: string;
  if (scale > 0) {
    const suffix = digits.slice(-scale);
    if (suffix.length !== scale || /[1-9]/.test(suffix)) throw new Error(message);
    integerDigits = digits.slice(0, -scale) || '0';
  } else {
    if (digits.length - scale > 16) throw new Error(message);
    integerDigits = digits + '0'.repeat(-scale);
  }
  const result = Number(sign * BigInt(integerDigits));
  if (!Number.isSafeInteger(result)) throw new Error(message);
  return result;
}
