import { describe, expect, it } from 'vitest';
import { storedReason } from '../src/ai/litert';

const GB = 1024 ** 3;

describe('storedReason: 앱을 다시 열었을 때 LiteRT-LM 모델 상태 설명', () => {
  it('받은 적 없음', () => {
    expect(storedReason(null, 0, null)).toBe('모델을 받은 뒤에 쓸 수 있어요.');
  });

  it('받다가 앱이 닫힘: 받은 양과 이어 받기를 알려 준다', () => {
    const r = storedReason(null, 1.3 * GB, { total: 2.2 * GB });
    expect(r).toContain('1.3GB / 2.2GB');
    expect(r).toContain('이어서 받기');
  });

  it('다 받았지만 확인 전에 닫힘: 다시 받지 않는다고 알려 준다', () => {
    expect(storedReason(null, 2.2 * GB, { total: 2.2 * GB })).toContain('다시 받지 않고 확인만');
  });

  it('받아 둔 모델 파일이 지워짐', () => {
    expect(storedReason({ size: 2.2 * GB }, 0, { total: 2.2 * GB })).toContain('지워졌어요');
  });

  it('받아 둔 모델 파일 크기가 다름', () => {
    expect(storedReason({ size: 2.2 * GB }, 1 * GB, null)).toContain('온전하지 않아요');
  });

  it('기록 없이 파일만 남음: 처음 받기 안내', () => {
    expect(storedReason(null, 1 * GB, null)).toBe('모델을 받은 뒤에 쓸 수 있어요.');
  });
});
