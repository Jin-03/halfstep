export function formatMinutes(min: number): string {
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 마지막 글자의 받침 정보. 한글이 아니면(예: "AI") 받침 없음으로 본다 */
function finalConsonant(word: string): { has: boolean; isRieul: boolean } {
  const ch = word.trim().at(-1) ?? '';
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return { has: false, isRieul: false };
  const jong = code % 28;
  return { has: jong !== 0, isRieul: jong === 8 };
}

/** 단어 + 조사. 예: josa('규칙', '으로') → '규칙으로', josa('AI', '이') → 'AI가' */
export function josa(word: string, kind: '이' | '을' | '은' | '으로'): string {
  const { has, isRieul } = finalConsonant(word);
  switch (kind) {
    case '이':
      return word + (has ? '이' : '가');
    case '을':
      return word + (has ? '을' : '를');
    case '은':
      return word + (has ? '은' : '는');
    case '으로':
      return word + (has && !isRieul ? '으로' : '로');
  }
}

const dateFmt = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });

/** 날짜를 "2026년 12월 3일"처럼 */
export function formatDate(t: number): string {
  return dateFmt.format(t);
}

/** 시각을 "오후 8:12"처럼 */
export function formatClock(t: number): string {
  return new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
}

/** 시작과 끝 시각. 오전/오후가 같으면 한 번만 쓴다: "오후 9:05 ~ 9:17", "오전 11:50 ~ 오후 12:10" */
export function formatClockRange(start: number, end: number): string {
  const a = formatClock(start);
  const b = formatClock(end);
  const [period, time] = b.split(' ');
  return `${a} ~ ${time && a.startsWith(`${period} `) ? time : b}`;
}

/** 시각을 오늘/어제/날짜와 함께: "오후 8:12", "어제 오후 8:12", "12월 3일 오후 8:12" */
export function formatWhen(t: number, now = Date.now()): string {
  const day = (x: number) => new Date(x).toDateString();
  if (day(t) === day(now)) return formatClock(t);
  if (day(t) === day(now - 86_400_000)) return `어제 ${formatClock(t)}`;
  const d = new Date(t);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${formatClock(t)}`;
}

/**
 * 끝낸 일을 한 문장으로: "3일 동안 1시간 20분을 들여 5단계를 해냈어요".
 * 하루에 끝냈거나 시간 기록이 없으면 그 부분은 뺀다. 예상 시간은 쓰지 않는다 [결정 2026-12-16]
 */
export function finishedText({ days, minutes, steps }: { days: number; minutes?: number; steps: number }): string {
  const spent = [days > 1 && `${days}일 동안`, minutes && `${formatMinutes(minutes)}을 들여`].filter(Boolean).join(' ');
  // 좁은 화면에서는 "들여"와 단계 사이에서만 줄이 바뀌게 나머지 빈칸은 안 끊어지는 빈칸으로
  return [spent, `${steps}단계를 해냈어요`].filter(Boolean).map((part) => part.replace(/ /g, '\u00a0')).join(' ');
}

/** 얼마나 했는지: "2/6단계". 단계가 없으면 "아직 단계가 없어요" */
export function progressText(p: { done: number; total: number } | undefined): string {
  return p && p.total > 0 ? `${p.done}/${p.total}단계` : '아직 단계가 없어요';
}
