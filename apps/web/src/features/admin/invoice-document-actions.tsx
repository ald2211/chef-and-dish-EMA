import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Eye, FileDown, MessageCircle, Printer } from 'lucide-react';
import { workspaceLogoUrl } from '../../app/brand.js';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button } from '../../shared/components/ui.js';
import { renderInvoicePages, saveInvoicePdf, type InvoiceDocument } from './invoice-pdf.js';
import { InvoiceWhatsAppShare } from './invoice-whatsapp-share.js';

async function loadLogo() {
  const logo = new Image();
  logo.src = workspaceLogoUrl;
  await logo.decode();
  return logo;
}

type DocumentAction = 'preview' | 'print' | 'save' | 'share';
const actions = [
  { action: 'preview', label: 'Preview invoice', Icon: Eye, dialog: true },
  { action: 'print', label: 'Print', Icon: Printer },
  { action: 'save', label: 'Save to PDF', Icon: FileDown },
  { action: 'share', label: 'Share on WhatsApp', Icon: MessageCircle, dialog: true }
] as const;

export function InvoiceDocumentActions({ invoice, fileName, phone, compact }: {
  invoice: InvoiceDocument | undefined; fileName: string; phone: string; compact: boolean
}) {
  const logo = useQuery({ queryKey: ['invoice-logo', workspaceLogoUrl], queryFn: loadLogo, staleTime: Infinity });
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ action: Exclude<DocumentAction, 'save'>; pages: string[]; invoice: InvoiceDocument } | null>(null);
  const printSheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open?.action !== 'print' || !printSheet.current) return;
    let active = true;
    const finish = () => setOpen(null);
    window.addEventListener('afterprint', finish);
    void Promise.all(Array.from(printSheet.current.querySelectorAll('img'), (image) => image.decode()))
      .then(() => { if (active) window.print(); })
      .catch(() => {
        if (!active) return;
        setError('Could not prepare the printed invoice. Try again.');
        finish();
      });
    return () => {
      active = false;
      window.removeEventListener('afterprint', finish);
    };
  }, [open]);

  function run(action: DocumentAction) {
    setError(null);
    if (!logo.data) return;
    if (!invoice) { setError('Load the customer’s billing details before opening the invoice document.'); return; }
    try {
      const pages = renderInvoicePages(invoice, logo.data);
      if (action === 'save') saveInvoicePdf(pages, fileName);
      else setOpen({ action, pages, invoice });
    } catch {
      setError('Could not prepare the invoice document. Try again.');
    }
  }

  return <div className={compact ? 'invoice-card-tools' : 'invoice-document-actions'}>
    {actions.map(({ label, Icon, action, ...options }) => <Tooltip key={action} label={label}>
      <Button variant="ghost" size={compact ? 'icon' : 'default'} aria-label={label}
        aria-haspopup={'dialog' in options ? 'dialog' : undefined} disabled={!logo.data} onClick={() => run(action)}>
        <Icon size={17} aria-hidden="true" />{!compact && label}
      </Button>
    </Tooltip>)}
    {logo.isError && <div className="invoice-document-error" role="alert">
      Could not load the invoice logo. <Button variant="ghost" onClick={() => void logo.refetch()}>Retry</Button>
    </div>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {open?.action === 'preview' && <InvoicePreview invoice={open.invoice} pages={open.pages} onClose={() => setOpen(null)} />}
    {open?.action === 'share' && <InvoiceWhatsAppShare invoice={open.invoice} pages={open.pages} fileName={fileName} phone={phone} onClose={() => setOpen(null)} />}
    {open?.action === 'print' && createPortal(<div ref={printSheet} className="invoice-print-sheet" aria-hidden="true">
      {open.pages.map((page, index) => <img key={index} src={page} alt="" />)}
    </div>, document.body)}
  </div>;
}

function InvoicePreview({ invoice, pages, onClose }: { invoice: InvoiceDocument; pages: readonly string[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className="modal-card invoice-preview-dialog" aria-labelledby={title} onClose={onClose}>
    <div className="modal-heading"><h2 id={title}>Invoice preview</h2><ModalCloseButton onClick={() => dialog.current?.close()} /></div>
    <div className="invoice-preview-pages">
      {pages.map((page, index) => <img key={index} src={page} alt={`Invoice ${invoice.number}, page ${index + 1} of ${pages.length}`} />)}
    </div>
    <div className="sr-only">
      <p>Chef &amp; Dish invoice {invoice.number}, issued {invoice.issuedDate}</p>
      <p>Bill to {invoice.customerName}</p>
      {invoice.customerDetails.map((detail, index) => <p key={index}>{detail}</p>)}
      <p>Event {invoice.eventName}</p>
      <table><caption>Invoice lines in INR</caption><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead>
        <tbody>{invoice.lines.map((line, index) => <tr key={index}><td>{line.description}</td><td>{line.quantity}</td><td>{line.amount}</td></tr>)}</tbody>
      </table>
      <dl>{invoice.totals.map((total) => <div key={total.label}><dt>{total.label}</dt><dd>{total.amount}</dd></div>)}</dl>
    </div>
  </dialog>;
}
