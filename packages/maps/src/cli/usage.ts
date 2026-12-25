/** The command was asked for something it does not do; exits 2. */
export class UsageError extends Error {}

export function numberOption(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (value.trim() === '' || !Number.isFinite(number) || number < 0) throw new UsageError(`--${name} takes a number, not "${value}"`);
  return number;
}

/** The size as a person reads it. */
export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;
