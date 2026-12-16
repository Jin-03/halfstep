import { describe, expect, it } from 'vitest';
import { finishedText as raw } from '../src/ui/format';

// 안 끊어지는 빈칸을 보통 빈칸으로
const finishedText = (p: Parameters<typeof raw>[0]) => raw(p).replace(/\u00a0/g, ' ');

describe('끝낸 일 한 문장', () => {
  it('기록이 있는 것만 쓴다', () => {
    expect(finishedText({ days: 3, minutes: 80, steps: 5 })).toBe('3일 동안 1시간 20분을 들여 5단계를 해냈어요');
    expect(finishedText({ days: 1, minutes: 80, steps: 5 })).toBe('1시간 20분을 들여 5단계를 해냈어요');
    expect(finishedText({ days: 3, steps: 5 })).toBe('3일 동안 5단계를 해냈어요');
    expect(finishedText({ days: 0, steps: 5 })).toBe('5단계를 해냈어요');
    // 1분이 안 되는 기록은 "0분"이라고 쓰지 않는다
    expect(finishedText({ days: 1, minutes: 0, steps: 1 })).toBe('1단계를 해냈어요');
  });

  it('줄은 단계 앞에서만 바뀐다', () => {
    expect(raw({ days: 3, minutes: 80, steps: 5 }).split(' ')).toHaveLength(2);
  });
});
