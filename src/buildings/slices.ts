// 긴 준비 작업을 프레임 사이에 나눠 돌린다. 작업은 끊어도 되는 곳마다 yield하는 제너레이터다
export type Steps<T> = Generator<void, T>;

export function drain<T>(steps: Steps<T>): T {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

// 한 번에 budgetMs까지만 돌고 pause를 기다린다. cancelled면 제너레이터를 닫고(finally 실행) null
export async function runSliced<T>(
  steps: Steps<T>,
  budgetMs: number,
  pause: () => Promise<void>,
  cancelled: () => boolean,
): Promise<T | null> {
  for (;;) {
    if (cancelled()) {
      steps.return(undefined as T);
      return null;
    }
    const t0 = performance.now();
    do {
      const r = steps.next();
      if (r.done) return r.value;
    } while (performance.now() - t0 < budgetMs);
    await pause();
  }
}

export const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));
