import { create } from "zustand";

type Operation = { label: string };
export const useLoading = create<{ operations: Operation[] }>(() => ({
  operations: [],
}));

export function startLoading(label: string) {
  const operation = { label };
  useLoading.setState(({ operations }) => ({
    operations: [...operations, operation],
  }));
  return () =>
    useLoading.setState(({ operations }) => ({
      operations: operations.filter((entry) => entry !== operation),
    }));
}

export async function withLoading<T>(label: string, run: () => Promise<T>) {
  const stop = startLoading(label);
  try {
    return await run();
  } finally {
    stop();
  }
}
