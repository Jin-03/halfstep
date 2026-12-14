import { useLiveQuery } from 'dexie-react-hooks';
import { db, type SettingKey } from './schema';

export interface SettingValues {
  /** 'auto' = 쓸 수 있는 첫 엔진, 그 밖에는 엔진 id */
  enginePref: string;
  migratedFromLocalStorage: boolean;
  lastBackupAt: number;
  persistGranted: boolean;
  /** 홈에 고정한 일. null이면 가장 최근에 손댄 일 */
  pinnedGoalId: string | null;
  /** 완료 축하(진동, 토스트, 색종이, 축하 창, 체크 효과) 켜기 */
  celebration: boolean;
  /** 받아 둔 WebLLM 모델 id. null이면 받지 않음 */
  webllmModel: string | null;
  /** WebLLM 모델을 마지막으로 메모리에 올려 본 기록 (휴대폰 등에서 실패 원인을 찾으려고) */
  webllmDiag: WebllmDiag | null;
  /** 다 받아 둔 LiteRT-LM 모델 파일 (기기 안 OPFS). null이면 받지 않음 */
  litertModel: LitertModel | null;
}

export interface LitertModel {
  /** OPFS 안 파일 이름 */
  file: string;
  /** 바이트 수 (파일이 온전한지 확인용) */
  size: number;
}

export interface WebllmDiag {
  /** running: 올리는 중(페이지가 다시 시작돼 이 값이 남았다면 도중에 탭이 끝난 것), ok, failed */
  status: 'running' | 'ok' | 'failed';
  at: number;
  modelId: string;
  /** WebLLM이 알려 준 마지막 진행 문장 */
  progress: string;
  error?: string;
  /** 기기·GPU 정보 */
  device: string;
}

const DEFAULTS: SettingValues = {
  enginePref: 'auto',
  migratedFromLocalStorage: false,
  lastBackupAt: 0,
  persistGranted: false,
  pinnedGoalId: null,
  celebration: true,
  webllmModel: null,
  webllmDiag: null,
  litertModel: null,
};

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValues[K]> {
  const row = await db.settings.get(key);
  return (row?.value as SettingValues[K] | undefined) ?? DEFAULTS[key];
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValues[K]): Promise<void> {
  await db.settings.put({ key, value });
}

export function useSetting<K extends SettingKey>(key: K): SettingValues[K] | undefined {
  return useLiveQuery(() => getSetting(key), [key]);
}
