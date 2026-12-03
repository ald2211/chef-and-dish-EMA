import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import parsePhoneNumber, { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js/min';

export const defaultPhoneCountry: CountryCode = 'IN';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const aliases: Partial<Record<CountryCode, string>> = { GB: 'UK', US: 'USA', AE: 'UAE' };

function searchText(value: string): string {
  return value.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

const countries = getCountries().map((code) => {
  const name = regionNames.of(code) ?? code;
  return { code, name, callingCode: getCountryCallingCode(code), search: searchText(`${name} ${code} ${aliases[code] ?? ''}`) };
}).sort((first, second) => first.name.localeCompare(second.name, 'en'));

export function normalizePhone(value: string, country: CountryCode): string | null {
  const phone = parsePhoneNumber(value.trim(), { defaultCountry: country, extract: false });
  return phone?.isPossible() && !phone.ext && phone.countryCallingCode === getCountryCallingCode(country) ? phone.number : null;
}

export function splitPhone(value: string) {
  const parsed = parsePhoneNumber(value, { extract: false });
  const country = parsed?.country ?? countries.find((entry) => entry.callingCode === parsed?.countryCallingCode)?.code ?? defaultPhoneCountry;
  return { country, phone: value };
}

export function PhoneField({ country, phone, onCountryChange, onPhoneChange, label = 'Phone', error, disabled = false, required = false, action }: {
  country: CountryCode;
  phone: string;
  onCountryChange: (country: CountryCode) => void;
  onPhoneChange: (phone: string) => void;
  label?: string;
  error?: string | undefined;
  disabled?: boolean;
  required?: boolean;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const pickerId = useId();
  const errorId = `${pickerId}-error`;
  const selectedName = regionNames.of(country) ?? country;
  const prefix = `+${getCountryCallingCode(country)}`;
  const filter = searchText(query);
  const digits = /^\+?\d+$/.test(filter) ? filter.replace(/^\+/, '') : '';
  const matches = open ? countries.filter((entry) => digits ? entry.callingCode.startsWith(digits) : entry.search.includes(filter)) : [];

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  return <div className="customer-phone-field" ref={field} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <div className="customer-country-code">
      <span>Country code</span>
      <button ref={trigger} className="customer-country-trigger" type="button" aria-label={`Country code ${prefix}, ${selectedName}`} aria-expanded={open} aria-controls={open ? pickerId : undefined} disabled={disabled}
        onClick={() => { setQuery(''); setOpen(!open); }}>
        <span>{prefix}</span><ChevronDown size={14} aria-hidden="true" />
      </button>
    </div>
    <label>{label}<input ref={phoneInput} name="phone" type="tel" autoComplete="tel-national" value={phone} maxLength={40} disabled={disabled} required={required}
      aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} onChange={(event) => onPhoneChange(event.target.value)} /></label>
    {action && <div className="customer-phone-action">{action}</div>}
    {error && <small id={errorId} className="customer-field-error" role="alert">{error}</small>}
    {open && <div className="customer-country-popup" id={pickerId} role="group" aria-label="Choose a calling code">
      <label>Search countries or codes
        <input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault();
            firstResult.current?.focus();
          }
        }} />
      </label>
      {matches.length ? <ul>{matches.map((entry, index) => <li key={entry.code}>
        <button ref={index === 0 ? firstResult : undefined} type="button" aria-pressed={entry.code === country} onClick={() => {
          onCountryChange(entry.code);
          setOpen(false);
          phoneInput.current?.focus();
        }}><span>{entry.name}</span><span>+{entry.callingCode}</span></button>
      </li>)}</ul> : <p className="muted" role="status">No countries match your search.</p>}
    </div>}
  </div>;
}
