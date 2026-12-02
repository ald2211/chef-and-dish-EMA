import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './ui.js';

export function ModalCloseButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <Button variant="ghost" size="icon" aria-label="Close" onClick={onClick} disabled={disabled}>
    <X aria-hidden="true" size={18} />
  </Button>;
}

export function Modal({ title, children, onClose, closeDisabled = false }: { title: string; children: ReactNode; onClose: () => void; closeDisabled?: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (!closeDisabled && event.target === event.currentTarget) onClose(); }}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-heading"><h2 id="modal-title">{title}</h2><ModalCloseButton onClick={onClose} disabled={closeDisabled} /></div>
      {children}
    </section>
  </div>;
}
