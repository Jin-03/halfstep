/**
 * 일 페이지의 편집 버튼 (2026-12-16). 휴대폰은 늘 따라오는 맨 위 줄 오른쪽, PC는 제목 오른쪽에 둔다.
 * "완료"라고 쓰면 일을 끝내는 것과 헷갈리므로 "편집 끝"이라고 한다.
 */
export function EditToggle({ editing, onChange, className }: { editing: boolean; onChange: (next: boolean) => void; className: string }) {
  const toggle = () => {
    // 고치던 칸이 있으면 먼저 저장한다 (버튼을 눌러도 입력 칸의 포커스가 안 풀리는 브라우저가 있다)
    if (editing) (document.activeElement as HTMLElement | null)?.blur();
    onChange(!editing);
  };
  return (
    <button type="button" className={`${editing ? 'primary' : 'secondary'} small edit-toggle ${className}`} onClick={toggle}>
      {editing ? '편집 끝' : '편집'}
    </button>
  );
}
