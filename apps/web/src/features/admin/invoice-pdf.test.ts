import { afterEach, expect, it, vi } from 'vitest';
import { createInvoicePdf, renderInvoicePages, type InvoiceDocument } from './invoice-pdf.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('writes a PDF with linked pages, every invoice line, and the final amount due', async () => {
  const fillText = vi.fn();
  const drawImage = vi.fn();
  const canvas = {
    getContext: () => ({
      scale: vi.fn(),
      fillRect: vi.fn(),
      drawImage,
      fillText,
      measureText: (value: string) => ({ width: value.length * 6 })
    }),
    toDataURL: () => 'data:image/jpeg;base64,/9j/2Q=='
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('Image', class {});

  const invoice: InvoiceDocument = {
    number: 'INV-2026-001',
    issuedDate: '26/11/2026',
    customerName: 'राधा Catering',
    customerDetails: ['Bengaluru'],
    eventName: 'Wedding',
    lines: Array.from({ length: 100 }, (_, index) => ({
      description: `Meal service ${index + 1}`, quantity: '2', amount: '₹100.00'
    })),
    totals: [
      { label: 'Paid', amount: '₹1,500.00' },
      { label: 'Amount waived', amount: '₹500.00' },
      { label: 'Balance due', amount: '₹8,000.00', kind: 'due' }
    ]
  };

  const logo = new Image();
  const renderedPages = renderInvoicePages(invoice, logo);
  const pdf = createInvoicePdf(renderedPages);
  expect(pdf.type).toBe('application/pdf');
  const text = new TextDecoder('latin1').decode(await pdf.arrayBuffer());
  expect(text).toMatch(/^%PDF-1\.4/);
  const pages = [...text.matchAll(/\/Type \/Page\b/g)].length;
  expect(pages).toBeGreaterThan(1);
  expect(drawImage).toHaveBeenCalledTimes(pages);
  expect(drawImage).toHaveBeenCalledWith(logo, expect.any(Number), expect.any(Number), 62, 62);
  expect(text).toContain(`/Type /Pages /Count ${pages}`);
  for (const line of invoice.lines) {
    expect(fillText).toHaveBeenCalledWith(line.description, expect.any(Number), expect.any(Number), expect.any(Number));
  }
  expect(fillText).toHaveBeenCalledWith(invoice.customerName, expect.any(Number), expect.any(Number), expect.any(Number));
  expect(fillText).toHaveBeenCalledWith('₹8,000.00', expect.any(Number), expect.any(Number), expect.any(Number));

  const start = Number(text.match(/startxref\n(\d+)/)?.[1]);
  expect(text.slice(start, start + 4)).toBe('xref');
  const entries = [...text.slice(start).matchAll(/^(\d{10}) 00000 n /gm)];
  expect(entries).toHaveLength(2 + pages * 3);
  for (const [index, entry] of entries.entries()) {
    expect(text.slice(Number(entry[1]))).toMatch(new RegExp(`^${index + 1} 0 obj\\n`));
  }
});
