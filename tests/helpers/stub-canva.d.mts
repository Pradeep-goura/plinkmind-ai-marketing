export const CANVA_ID: string;
export const CANVA_SECRET: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function startStubCanva(): Promise<{ url: string; state: any; close(): Promise<void> }>;
