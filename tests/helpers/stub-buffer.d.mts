export const BUFFER_KEY: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function startStubBuffer(): Promise<{ url: string; state: any; close(): Promise<void> }>;
