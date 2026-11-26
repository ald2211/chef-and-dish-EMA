interface InvoiceDocument {
  number: string;
  issuedDate: string;
  customerName: string;
  customerDetails: string[];
  eventName: string;
  lines: { description: string; quantity: string; rate: string; discount: string; amount: string }[];
  totals: { label: string; amount: string; kind?: 'total' | 'due' }[];
}

export type { InvoiceDocument };

const pageWidth = 595;
const pageHeight = 842;
const margin = 45;
const right = pageWidth - margin;
const bottom = pageHeight - 62;
const scale = 2;
const green = '#31563c';
const ink = '#18221b';
const muted = '#526057';
const lineColor = '#dce3dc';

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

function renderPages(invoice: InvoiceDocument): Uint8Array<ArrayBuffer>[] {
  const canvas = document.createElement('canvas');
  canvas.width = pageWidth * scale;
  canvas.height = pageHeight * scale;
  const drawingContext = canvas.getContext('2d', { alpha: false });
  if (!drawingContext) throw new Error('The browser could not create the invoice page.');
  const context = drawingContext;
  context.scale(scale, scale);
  context.textBaseline = 'top';
  const pages: Uint8Array<ArrayBuffer>[] = [];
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
    context.fillStyle = green;
    context.font = 'bold 19px Arial, sans-serif';
    text('CHEF & DISH', margin, margin, 230);
    text('INVOICE', right, margin, 230, 'right');
    context.font = 'bold 11px Arial, sans-serif';
    text(invoice.number, right, margin + 25, 230, 'right');
    context.fillStyle = muted;
    context.font = '10px Arial, sans-serif';
    text(`Issued ${invoice.issuedDate}`, right, margin + 41, 230, 'right');
    rule(margin + 60);
    y = margin + 76;
  }

  function finishPage() {
    rule(pageHeight - 50);
    context.fillStyle = muted;
    context.font = '9px Arial, sans-serif';
    text('Amounts in INR', margin, pageHeight - 40, 230);
    text(`Page ${pages.length + 1}`, right, pageHeight - 40, 100, 'right');
    const jpeg = canvas.toDataURL('image/jpeg', 0.92);
    const prefix = 'data:image/jpeg;base64,';
    if (!jpeg.startsWith(prefix)) throw new Error('The browser could not encode the invoice page.');
    const bytes = atob(jpeg.slice(prefix.length));
    const image = new Uint8Array(bytes.length);
    for (let index = 0; index < bytes.length; index++) image[index] = bytes.charCodeAt(index);
    pages.push(image);
  }

  function tableHeader() {
    context.fillStyle = '#f1f5ef';
    context.fillRect(margin, y, right - margin, 24);
    context.fillStyle = green;
    context.font = 'bold 10px Arial, sans-serif';
    text('Description', margin + 7, y + 7, 202);
    text('Qty', 291, y + 7, 38, 'right');
    text('Rate', 372, y + 7, 74, 'right');
    text('Discount', 453, y + 7, 74, 'right');
    text('Amount', right - 7, y + 7, 83, 'right');
    y += 24;
  }

  try {
    startPage();
    context.fillStyle = green;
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
      const description = wrapText(context, line.description, 202);
      const height = description.length * 14 + 12;
      if (y + height > bottom) {
        finishPage();
        startPage();
        tableHeader();
      }
      context.fillStyle = ink;
      context.font = '11px Arial, sans-serif';
      description.forEach((value, index) => text(value, margin + 7, y + 6 + index * 14, 202));
      text(line.quantity, 291, y + 6, 38, 'right');
      text(line.rate, 372, y + 6, 74, 'right');
      text(line.discount, 453, y + 6, 74, 'right');
      text(line.amount, right - 7, y + 6, 83, 'right');
      y += height;
      rule(y);
    }

    if (y + 20 + invoice.totals.length * 24 > bottom) {
      finishPage();
      startPage();
    }
    y += 20;
    for (const total of invoice.totals) {
      if (total.kind === 'due') {
        context.fillStyle = '#f1f5ef';
        context.fillRect(284, y, right - 284, 24);
      }
      context.fillStyle = total.kind === 'due' ? green : ink;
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

export function createInvoicePdf(invoice: InvoiceDocument): Blob {
  const images = renderPages(invoice);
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

export function saveInvoicePdf(invoice: InvoiceDocument, fileName: string) {
  const url = URL.createObjectURL(createInvoicePdf(invoice));
  const download = document.createElement('a');
  download.href = url;
  download.download = `${fileName.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`;
  document.body.append(download);
  try {
    download.click();
  } finally {
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
