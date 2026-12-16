const ITEMS = [
  { href: '#/settings/ai', label: 'AI 설정', about: '단계를 나눌 AI 고르기' },
  { href: '#/settings/templates', label: '템플릿 설정', about: '자주 쓰는 단계 묶음 만들고 고치기' },
  { href: '#/settings/data', label: '백업과 저장 공간', about: '파일로 저장하고 다시 가져오기' },
  { href: '#/settings/display', label: '화면 설정', about: '축하 효과 켜고 끄기' },
  { href: '#/settings/history', label: '되돌리기', about: '실수로 지우거나 바꾼 것 되돌리기' },
];

/** 설정 (2026-12-16): 메뉴가 길어져서 설정 다섯 가지를 여기로 모았다 */
export function SettingsList() {
  return (
    <section className="list-page">
      <header className="page-head">
        <h1>설정</h1>
      </header>
      <ul className="title-list" role="list">
        {ITEMS.map((i) => (
          <li key={i.href}>
            <a href={i.href}>
              <span>{i.label}</span>
              <span className="list-meta">{i.about}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
