import { useEffect, useRef } from 'react';

interface Props {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 되돌릴 수 없는 일을 하기 전에 묻는 창. 화면에 그리면 바로 열린다.
 * 실수로 눌러도 안전하도록 처음 초점은 "취소"에 둔다. Esc·뒤로 가기·바깥 누르기는 취소와 같다.
 */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      onCancel={(ev) => { ev.preventDefault(); onCancel(); }}
      onClose={onCancel}
      onClick={(ev) => { if (ev.target === ev.currentTarget) onCancel(); }}
    >
      <div className="confirm-body">
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button type="button" className="secondary" autoFocus onClick={onCancel}>취소</button>
          <button type="button" className="primary confirm-danger" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </dialog>
  );
}
