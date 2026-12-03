import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { createInvoicePdf, invoicePdfFileName, saveInvoicePdf, type InvoiceDocument } from './invoice-pdf.js';

function internationalNumber(value: string): string | null {
  const compact = value.trim().replace(/[\s().-]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{6,14}$/.test(compact) ? compact.slice(1) : null;
}

function savedPhoneInput(phone: string): string {
  const international = internationalNumber(phone);
  if (international) return `+${international}`;
  const compact = phone.trim().replace(/[\s().-]/g, '');
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^91[6-9]\d{9}$/.test(compact)) return `+${compact}`;
  return phone;
}

export function InvoiceWhatsAppShare({ invoice, pages, fileName, phone, onClose }: {
  invoice: InvoiceDocument;
  pages: readonly string[];
  fileName: string;
  phone: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const phoneHint = useId();
  const [recipient, setRecipient] = useState(() => savedPhoneInput(phone));
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const number = internationalNumber(recipient);
  const name = invoicePdfFileName(fileName);
  const canSharePdf = typeof navigator.share === 'function' &&
    navigator.canShare?.({ files: [new File(['%PDF-1.4'], name, { type: 'application/pdf' })] });
  const message = `Hello, I'm sharing invoice ${invoice.number} from Chef & Dish.`;
  const chatUrl = number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null;

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function downloadForChat(event: MouseEvent<HTMLAnchorElement>) {
    setError(null);
    try {
      saveInvoicePdf(pages, fileName);
    } catch {
      event.preventDefault();
      setError('Could not prepare the invoice PDF. Try again.');
    }
  }

  async function sharePdf() {
    setError(null);
    setSharing(true);
    try {
      const file = new File([createInvoicePdf(pages)], name, { type: 'application/pdf' });
      if (!navigator.canShare({ files: [file] })) {
        setError('Use Open WhatsApp and download PDF to attach this invoice.');
        return;
      }
      await navigator.share({ files: [file], title: `Invoice ${invoice.number}` });
      dialog.current?.close();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        setError('Could not share the PDF. Use Open WhatsApp and download PDF or try again.');
      }
    } finally {
      setSharing(false);
    }
  }

  return <dialog className="modal-card invoice-whatsapp-dialog" ref={dialog} aria-labelledby={title} onClose={onClose}>
    <div className="modal-heading">
      <h2 id={title}>Share invoice on WhatsApp</h2>
      <ModalCloseButton onClick={() => dialog.current?.close()} />
    </div>
    <p className="muted">{invoice.number} · {invoice.customerName}</p>
    <label>Customer WhatsApp number
      <input type="tel" value={recipient} maxLength={40} autoComplete="off" aria-describedby={phoneHint} onChange={(event) => { setRecipient(event.target.value); setError(null); }} />
    </label>
    <p className="muted" id={phoneHint}>Include the country code, such as +91 for India.</p>
    <div className="invoice-action-row">
      {chatUrl
        ? <a className="button" href={chatUrl} target="_blank" rel="noopener noreferrer" onClick={downloadForChat}>Open WhatsApp and download PDF</a>
        : <button className="button" type="button" disabled>Open WhatsApp and download PDF</button>}
      {canSharePdf && <button className="button button-secondary" type="button" disabled={sharing} onClick={() => void sharePdf()}>{sharing ? 'Opening share menu…' : 'Share PDF'}</button>}
    </div>
    <p className="muted">Attach the downloaded PDF in the customer’s chat.{canSharePdf && ' With Share PDF, choose WhatsApp and select the customer.'}</p>
    {error && <p className="error-message" role="alert">{error}</p>}
  </dialog>;
}
