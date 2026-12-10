"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import pos from "../fnb-pos.module.css";

export default function FnbDialog({
  title,
  children,
  busy = false,
  onClose,
}: {
  title: string;
  children: ReactNode;
  busy?: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  return (
    <dialog
      aria-labelledby={id}
      className={pos.receiptDialog}
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <div className={pos.dialogHeading}>
        <h2 id={id}>{title}</h2>
        <button
          aria-label="Tutup"
          disabled={busy}
          onClick={onClose}
          type="button"
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
