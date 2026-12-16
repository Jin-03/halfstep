import { useCallback, useEffect, useRef, useState } from 'react';
import { ENGINES } from '../ai';
import { deviceReport } from '../ai/webgpu';
import type { Availability, Engine } from '../ai/types';
import { setSetting, useSetting } from '../db/settings';
import { useActions } from './actions';
import { ConfirmDialog } from './ConfirmDialog';
import { josa } from './format';

const STATUS_TEXT: Record<Availability['status'], string> = {
  ready: '사용 가능',
  'needs-download': '모델 받기 필요',
  downloading: '받는 중',
  unsupported: '사용 불가',
};

export function AiSettings() {
  const pref = useSetting('enginePref');
  const [device, setDevice] = useState<string | null>(null);
  const { run } = useActions();
  const [status, setStatus] = useState<Record<string, Availability>>({});
  /** 쓸 수 없는 상태여도 받은 파일이 남아 있는 엔진 (지우기 버튼) */
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<{ id: string; ratio: number } | null>(null);
  /** 지우기를 눌러 확인을 기다리는 엔진 */
  const [removing, setRemoving] = useState<Engine | null>(null);
  const abort = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    const entries = await Promise.all(ENGINES.map(async (e) => [e.id, await e.available()] as const));
    setStatus(Object.fromEntries(entries));
    const files = await Promise.all(ENGINES.map(async (e) => [e.id, (await e.hasStoredFiles?.()) ?? false] as const));
    setStored(Object.fromEntries(files));
  }, []);

  useEffect(() => {
    void refresh();
    return () => abort.current?.abort();
  }, [refresh]);

  const download = async (e: Engine) => {
    if (!e.download) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setProgress({ id: e.id, ratio: 0 });
    try {
      await run(`${e.label} 모델 받기`, null, () => e.download!((ratio) => setProgress({ id: e.id, ratio }), ctrl.signal), {
        skipUndo: true,
      });
    } finally {
      abort.current = null;
      setProgress(null);
      void refresh();
    }
  };

  const remove = async (e: Engine) => {
    if (!e.remove) return;
    try {
      await run(`${e.label} 모델 지우기`, null, () => e.remove!(), { skipUndo: true });
    } finally {
      void refresh();
    }
  };

  const ready = ENGINES.filter((e) => status[e.id]?.status === 'ready');
  const autoEngine = ready[0];

  return (
    <article className="settings">
      <h1>AI 설정</h1>
      <p className="hint">목표를 나누고, 단계를 쪼개고, 단계를 더 제안할 때 쓸 방법을 고르세요. 모든 AI는 기기 안에서 동작해요.</p>

      <fieldset className="engine-choice">
        <legend>나누는 방법</legend>
        <label className="engine-option">
          <input type="radio" name="engine" checked={pref === 'auto'} onChange={() => void setSetting('enginePref', 'auto')} />
          <span className="engine-body">
            <span className="engine-name">자동</span>
            <span className="engine-desc">
              쓸 수 있는 AI를 먼저 쓰고, 없으면 기본 규칙을 써요.
              {autoEngine && ` 지금은 ${josa(autoEngine.label, '을')} 써요.`}
            </span>
          </span>
        </label>
        {ENGINES.map((e) => {
          const a = status[e.id];
          const downloading = progress?.id === e.id;
          return (
            <label key={e.id} className="engine-option">
              <input type="radio" name="engine" checked={pref === e.id} onChange={() => void setSetting('enginePref', e.id)} />
              <span className="engine-body">
                <span className="engine-name">
                  {e.label}
                  {a && (
                    <span className={`engine-status s-${downloading ? 'downloading' : a.status}`}>
                      {STATUS_TEXT[downloading ? 'downloading' : a.status]}
                    </span>
                  )}
                </span>
                <span className="engine-desc">{e.description}</span>
                {a?.reason && a.status !== 'ready' && <span className="engine-desc">{a.reason}</span>}
                {downloading && (
                  <span className="download">
                    <span className="bar" role="progressbar" aria-label={`${e.label} 모델 받는 중`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.ratio * 100)}>
                      <span style={{ width: `${progress.ratio * 100}%` }} />
                    </span>
                    <span className="download-row">
                      {Math.round(progress.ratio * 100)}%
                      <button type="button" className="text-btn" onClick={(ev) => { ev.preventDefault(); abort.current?.abort(); }}>
                        멈추기
                      </button>
                    </span>
                    <span className="engine-desc">받는 동안 이 화면을 켜 두세요. 앱을 닫거나 다른 앱으로 넘어가면 멈추고, 다시 열면 받은 데부터 이어 받을 수 있어요.</span>
                  </span>
                )}
                {!downloading && a?.status === 'needs-download' && e.download && !stored[e.id] && (
                  <button type="button" className="secondary small" onClick={(ev) => { ev.preventDefault(); void download(e); }}>
                    모델 받기
                  </button>
                )}
                {!downloading && a?.status === 'needs-download' && e.download && stored[e.id] && (
                  <button type="button" className="secondary small" onClick={(ev) => { ev.preventDefault(); void download(e); }}>
                    이어서 받기
                  </button>
                )}
                {!downloading && a?.status === 'ready' && e.remove && (
                  <button type="button" className="text-btn small" onClick={(ev) => { ev.preventDefault(); setRemoving(e); }}>
                    모델 지우기 (저장 공간 비우기)
                  </button>
                )}
                {!downloading && a?.status !== 'ready' && e.remove && stored[e.id] && (
                  <button type="button" className="text-btn small" onClick={(ev) => { ev.preventDefault(); setRemoving(e); }}>
                    받은 파일 지우기 (저장 공간 비우기)
                  </button>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>

      {removing && (
        <ConfirmDialog
          title="정말 지울까요?"
          message={`${removing.label}의 모델 파일을 이 기기에서 지워요. 다시 쓰려면 처음부터 새로 받아야 해요. 목표와 기록은 지워지지 않아요.`}
          confirmLabel="지우기"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null);
            void remove(removing);
          }}
        />
      )}

      <details className="diag">
        <summary>이 기기의 GPU 정보</summary>
        {device ? (
          <>
            <pre className="diag-text">{device}</pre>
            <button type="button" className="text-btn flush small" onClick={() => void navigator.clipboard?.writeText(device)}>
              복사
            </button>
          </>
        ) : (
          <button type="button" className="text-btn flush small" onClick={() => void deviceReport().then(setDevice)}>
            보기
          </button>
        )}
      </details>

      <p className="hint small">
        모델은 받을 때만 인터넷을 써요. 목표와 단계 내용은 기기 밖으로 나가지 않아요. LiteRT-LM은 휴대폰과 PC에서 모두 받아 쓸 수 있어요.
      </p>
    </article>
  );
}
