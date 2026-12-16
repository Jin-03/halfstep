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
  /** 다 받아 둔 LiteRT-LM 모델 파일 (기기 안 OPFS). null이면 받지 않음 */
  litertModel: LitertModel | null;
}

export interface LitertModel {
  /** OPFS 안 파일 이름 */
  file: string;
  /** 바이트 수 (파일이 온전한지 확인용) */
  size: number;
}

const DEFAULTS: SettingValues = {
  enginePref: 'auto',
  migratedFromLocalStorage: false,
  lastBackupAt: 0,
  persistGranted: false,
  pinnedGoalId: null,
  celebration: true,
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
