import { useRef, useState } from 'react';
import { applyImport, parseBackup, previewImport, type ImportPreview } from '../db/backup';
import { useActions } from './actions';

/** 백업 파일 고르기 → 미리 보기 → 가져오기. 설정과 빈 홈 화면에서 함께 쓴다 */
export function ImportBackup({ label = '백업 파일 고르기', onDone }: { label?: string; onDone?: () => void }) {
  const { run, notify } = useActions();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const nothingNew = !!preview && preview.newGoals === 0 && preview.newTemplates === 0 && preview.newSessions === 0;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const p = await run(
      '백업 읽기',
      null,
      async () => previewImport(parseBackup(await file.text())),
      { skipUndo: true },
    );
    if (p) setPreview(p);
    if (fileInput.current) fileInput.current.value = '';
  };

  const confirmImport = async () => {
    if (!preview) return;
    const r = await run('가져오기', null, () => applyImport(preview.parsed), { skipUndo: true });
    if (r) {
      notify(`목표 ${r.goals}개, 단계 ${r.steps}개, 템플릿 ${r.templates}개, 해 본 기록 ${r.sessions}개를 가져왔어요.`);
      setPreview(null);
      onDone?.();
    }
  };

  return (
    <>
      <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {!preview ? (
        <button type="button" className="secondary small" onClick={() => fileInput.current?.click()}>
          {label}
        </button>
      ) : (
        <div className="import-preview">
          <p>
            <strong>가져올 내용</strong>
            <br />
            목표 {preview.newGoals}개 (단계 {preview.newSteps}개){preview.newTemplates > 0 && `, 템플릿 ${preview.newTemplates}개`}
            {preview.newSessions > 0 && `, 해 본 기록 ${preview.newSessions}개`}
          </p>
          {(preview.skippedGoals > 0 || preview.skippedTemplates > 0) && (
            <p className="hint small">
              이미 있어서 건너뛸 것: {preview.skippedGoals > 0 && `목표 ${preview.skippedGoals}개`}
              {preview.skippedGoals > 0 && preview.skippedTemplates > 0 && ', '}
              {preview.skippedTemplates > 0 && `템플릿 ${preview.skippedTemplates}개`}
            </p>
          )}
          {preview.parsed.warnings.map((w) => (
            <p key={w} className="hint small">
              {w}
            </p>
          ))}
          <div className="button-row">
            <button
              type="button"
              className="primary small"
              disabled={nothingNew}
              onClick={() => void confirmImport()}
            >
              가져오기
            </button>
            <button type="button" className="text-btn" onClick={() => setPreview(null)}>
              취소
            </button>
          </div>
          {nothingNew && <p className="hint small">새로 가져올 것이 없어요.</p>}
        </div>
      )}
    </>
  );
}
