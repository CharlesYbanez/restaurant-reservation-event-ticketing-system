// A consistent return shape lets page code handle errors without try/catch everywhere.
export type Result<T> = { data: T | null; error: string | null };

export function ok<T>(data: T): Result<T> {
  return { data, error: null };
}

export function fail<T = never>(error: unknown): Result<T> {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return { data: null, error: message };
}
