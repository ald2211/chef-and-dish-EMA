interface InvoiceDocument {
  number: string;
  issuedDate: string;
  customerName: string;
  customerDetails: string[];
  eventName: string;
  lines: { description: string; quantity: string; amount: string }[];
  totals: { label: string; amount: string; kind?: 'total' | 'due' }[];
}

export type { InvoiceDocument };

const pageWidth = 595;
const pageHeight = 842;
const margin = 45;
const right = pageWidth - margin;
const bottom = pageHeight - 62;
const scale = 2;
const brand = '#4a260e';
const ink = '#261d17';
const muted = '#665850';
const lineColor = '#e7dcd3';
const surface = '#f6efe9';

function wrapText(context: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of value.trim().split(/\s+/)) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    if (context.measureText(word).width <= width) {
      line = word;
      continue;
    }
    line = '';
    for (const character of word) {
      if (context.measureText(line + character).width > width && line) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }
  return [...lines, line];
}

export function renderInvoicePages(invoice: InvoiceDocument, logo: CanvasImageSource): string[] {
  const canvas = document.createElement('canvas');
  canvas.width = pageWidth * scale;
  canvas.height = pageHeight * scale;
  const drawingContext = canvas.getContext('2d', { alpha: false });
  if (!drawingContext) throw new Error('The browser could not create the invoice page.');
  const context = drawingContext;
  context.scale(scale, scale);
  context.textBaseline = 'top';
  const pages: string[] = [];
  let y = margin;

  function text(value: string, x: number, top: number, width: number, align: CanvasTextAlign = 'left') {
    context.textAlign = align;
    context.fillText(value, x, top, width);
  }

  function rule(top: number) {
    context.fillStyle = lineColor;
    context.fillRect(margin, top, right - margin, 0.75);
  }

  function startPage() {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, pageWidth, pageHeight);
    context.drawImage(logo, margin, margin, 62, 62);
    context.fillStyle = brand;
    context.font = 'bold 18px Arial, sans-serif';
    text('Chef & Dish', margin + 74, margin + 21, 180);
    context.font = 'bold 28px Arial, sans-serif';
    text('Invoice', right, margin, 220, 'right');
    context.fillStyle = ink;
    context.font = 'bold 12px Arial, sans-serif';
    text(invoice.number, right, margin + 33, 220, 'right');
    context.fillStyle = muted;
    context.font = '10px Arial, sans-serif';
    text(`Issued ${invoice.issuedDate}`, right, margin + 50, 220, 'right');
    context.fillStyle = brand;
    context.fillRect(margin, margin + 76, right - margin, 1.25);
    y = margin + 95;
  }

  function finishPage() {
    rule(pageHeight - 50);
    context.fillStyle = muted;
    context.font = '9px Arial, sans-serif';
    text('Chef & Dish  ·  Amounts in INR', margin, pageHeight - 40, 230);
    text(`Page ${pages.length + 1}`, right, pageHeight - 40, 100, 'right');
    const jpeg = canvas.toDataURL('image/jpeg', 0.92);
    if (!jpeg.startsWith(jpegPrefix)) throw new Error('The browser could not encode the invoice page.');
    pages.push(jpeg);
  }

  function tableHeader() {
    context.fillStyle = surface;
    context.fillRect(margin, y, right - margin, 24);
    context.fillStyle = brand;
    context.font = 'bold 10px Arial, sans-serif';
    text('Description', margin + 9, y + 7, 282);
    text('Qty', 421, y + 7, 66, 'right');
    text('Amount (INR)', right - 9, y + 7, 115, 'right');
    y += 24;
  }

  try {
    startPage();
    context.fillStyle = brand;
    context.font = 'bold 10px Arial, sans-serif';
    text('BILL TO', margin, y, 235);
    text('EVENT', 309, y, 241);
    y += 17;
    context.fillStyle = ink;
    context.font = 'bold 12px Arial, sans-serif';
    const customer = wrapText(context, invoice.customerName, 235);
    const event = wrapText(context, invoice.eventName, 241);
    customer.forEach((line, index) => text(line, margin, y + index * 16, 235));
    event.forEach((line, index) => text(line, 309, y + index * 16, 241));
    context.fillStyle = muted;
    context.font = '10px Arial, sans-serif';
    const details = invoice.customerDetails.flatMap((detail) => wrapText(context, detail, 235));
    details.forEach((line, index) => text(line, margin, y + customer.length * 16 + index * 14, 235));
    y += Math.max(customer.length * 16 + details.length * 14, event.length * 16) + 20;

    tableHeader();
    for (const line of invoice.lines) {
      context.font = '11px Arial, sans-serif';
      const description = wrapText(context, line.description, 282);
      const height = description.length * 14 + 12;
      if (y + height > bottom) {
        finishPage();
        startPage();
        tableHeader();
      }
      context.fillStyle = ink;
      context.font = '11px Arial, sans-serif';
      description.forEach((value, index) => text(value, margin + 9, y + 6 + index * 14, 282));
      text(line.quantity, 421, y + 6, 66, 'right');
      text(line.amount, right - 9, y + 6, 115, 'right');
      y += height;
      rule(y);
    }

    if (y + 20 + invoice.totals.length * 24 > bottom) {
      finishPage();
      startPage();
    }
    y += 20;
    for (const total of invoice.totals) {
      if (total.kind) {
        context.fillStyle = total.kind === 'due' ? brand : surface;
        context.fillRect(284, y, right - 284, 24);
      }
      context.fillStyle = total.kind === 'due' ? '#fff' : ink;
      context.font = total.kind ? 'bold 12px Arial, sans-serif' : '11px Arial, sans-serif';
      text(total.label, 293, y + 6, 120);
      text(total.amount, right - 7, y + 6, 126, 'right');
      y += 24;
    }
    finishPage();
    return pages;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

const jpegPrefix = 'data:image/jpeg;base64,';

export function createInvoicePdf(pages: readonly string[]): Blob {
  const images = pages.map((page) => {
    const bytes = atob(page.slice(jpegPrefix.length));
    const image = new Uint8Array(bytes.length);
    for (let index = 0; index < bytes.length; index++) image[index] = bytes.charCodeAt(index);
    return image;
  });
  const encoder = new TextEncoder();
  const chunks: BlobPart[] = [];
  const offsets = [0];
  let byteLength = 0;
  function append(content: string | Uint8Array<ArrayBuffer>) {
    const bytes = typeof content === 'string' ? encoder.encode(content) : content;
    chunks.push(bytes);
    byteLength += bytes.byteLength;
  }
  function object(id: number, body: string, stream?: Uint8Array<ArrayBuffer>) {
    offsets[id] = byteLength;
    append(`${id} 0 obj\n${body}`);
    if (stream) {
      append('\nstream\n');
      append(stream);
      append('\nendstream');
    }
    append('\nendobj\n');
  }

  append('%PDF-1.4\n%âãÏÓ\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  const pageIds = images.map((_, index) => 3 + index * 3);
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);
  const drawing = encoder.encode(`q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /InvoicePage Do Q`);
  for (const [index, image] of images.entries()) {
    const id = 3 + index * 3;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /InvoicePage ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${pageWidth * scale} /Height ${pageHeight * scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.byteLength} >>`, image);
    object(id + 2, `<< /Length ${drawing.byteLength} >>`, drawing);
  }
  const crossReferenceOffset = byteLength;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${crossReferenceOffset}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

export function invoicePdfFileName(fileName: string): string {
  return `${fileName.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`;
}

export function saveInvoicePdf(pages: readonly string[], fileName: string) {
  const url = URL.createObjectURL(createInvoicePdf(pages));
  const download = document.createElement('a');
  download.href = url;
  download.download = invoicePdfFileName(fileName);
  document.body.append(download);
  try {
    download.click();
  } finally {
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
