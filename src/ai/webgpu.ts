/** WebGPU 지원 확인과 기기 정보 (LiteRT-LM, AI 설정, 비교 도구가 함께 쓴다) */

type GpuStatus = { ok: true; f16: boolean } | { ok: false; reason: string };
let gpuStatus: Promise<GpuStatus> | null = null;

/** WebGPU를 쓸 수 있는지. 없으면 이유를 돌려준다 (한 번만 확인) */
export function webgpuStatus(): Promise<GpuStatus> {
  return (gpuStatus ??= (async (): Promise<GpuStatus> => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
    if (!gpu) return { ok: false, reason: '이 브라우저는 WebGPU를 지원하지 않아요. 데스크톱 Chrome이나 Edge에서 쓸 수 있어요.' };
    const adapter = await gpu.requestAdapter().catch(() => null);
    if (!adapter) return { ok: false, reason: '이 기기의 GPU를 쓸 수 없어요.' };
    return { ok: true, f16: adapter.features.has('shader-f16') };
  })());
}

export const shortError = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

/** 기기·브라우저·GPU 정보 (진단용). 기기 밖으로 보내지 않고 화면에만 보여 준다 */
export async function deviceReport(): Promise<string> {
  const lines: string[] = [];
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    userAgentData?: { getHighEntropyValues(h: string[]): Promise<Record<string, unknown>> };
    gpu?: { requestAdapter(): Promise<GpuAdapterLike | null> };
  };
  try {
    const hi = await nav.userAgentData?.getHighEntropyValues(['model', 'platform', 'platformVersion', 'fullVersionList']);
    if (hi) {
      const browsers = (hi.fullVersionList as { brand: string; version: string }[] | undefined)?.map((b) => `${b.brand} ${b.version}`).join(', ');
      lines.push(`기기: ${hi.model || '?'} / ${hi.platform} ${hi.platformVersion}`, `브라우저: ${browsers}`);
    } else lines.push(`UA: ${navigator.userAgent}`);
  } catch {
    lines.push(`UA: ${navigator.userAgent}`);
  }
  lines.push(`기기 메모리(대략): ${nav.deviceMemory ?? '?'}GB`);
  try {
    const est = await navigator.storage?.estimate();
    if (est) lines.push(`저장 공간: 사용 ${mb(est.usage)} / 허용 ${mb(est.quota)}`);
  } catch { /* 없으면 넘어감 */ }
  try {
    const adapter = await nav.gpu?.requestAdapter();
    if (!adapter) lines.push('GPU: WebGPU 어댑터 없음');
    else {
      const info = adapter.info;
      if (info) lines.push(`GPU: ${[info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || '?'}`);
      lines.push(`shader-f16: ${adapter.features.has('shader-f16') ? '있음' : '없음'}`);
      const l = adapter.limits;
      lines.push(
        `maxBufferSize: ${mb(l.maxBufferSize)}`,
        `maxStorageBufferBindingSize: ${mb(l.maxStorageBufferBindingSize)}`,
        `maxComputeWorkgroupStorageSize: ${l.maxComputeWorkgroupStorageSize}`,
        `maxStorageBuffersPerShaderStage: ${l.maxStorageBuffersPerShaderStage}`,
        `maxComputeInvocationsPerWorkgroup: ${l.maxComputeInvocationsPerWorkgroup}`,
      );
    }
  } catch (err) {
    lines.push(`GPU 정보 읽기 실패: ${shortError(err)}`);
  }
  return lines.join('\n');
}

interface GpuAdapterLike {
  features: Set<string>;
  limits: Record<string, number>;
  info?: { vendor?: string; architecture?: string; device?: string; description?: string };
}

const mb = (n?: number) => (typeof n === 'number' ? `${Math.round(n / 1024 / 1024)}MB` : '?');
