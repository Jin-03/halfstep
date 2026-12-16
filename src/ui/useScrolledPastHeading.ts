import { useEffect, useState } from 'react';

/**
 * 본문의 큰 제목이 맨 위 줄 뒤로 올라가 안 보이는지 (휴대폰 맨 위 줄에 제목을 보일 때 쓴다).
 * 일 제목은 고치는 동안 입력 칸으로 바뀌므로, 요소를 붙잡아 두지 않고 그때그때 찾는다.
 */
export function useScrolledPastHeading(pageKey: string): boolean {
  const [past, setPast] = useState(false);

  useEffect(() => {
    const check = () => {
      const heading = document.querySelector('.main h1, .main .goal-title');
      const bar = document.querySelector('.topbar');
      setPast(!!heading && !!bar && heading.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom);
    };
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, [pageKey]);

  return past;
}
