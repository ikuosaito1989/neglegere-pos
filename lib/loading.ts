import { create } from "zustand";

type Operation = {
  label: string;
  progress?: { loaded: number; total: number };
  cancel?: () => void;
};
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

export function startTrackedLoading(label: string, cancel: () => void) {
  let operation: Operation = { label, cancel };
  useLoading.setState(({ operations }) => ({
    operations: [...operations, operation],
  }));
  return {
    progress(loaded: number, total: number) {
      const next = { ...operation, progress: { loaded, total } };
      useLoading.setState(({ operations }) => ({
        operations: operations.map((entry) =>
          entry === operation ? next : entry,
        ),
      }));
      operation = next;
    },
    stop() {
      useLoading.setState(({ operations }) => ({
        operations: operations.filter((entry) => entry !== operation),
      }));
    },
  };
}
