export type StubState = { requests: any[]; brain: (req: any, memo: any) => any; delayMs: number; memo: any };
export function defaultBrain(req: any, state: any): any;
export function startStubLlm(port?: number): Promise<{ state: StubState; url: string; close: () => Promise<void> }>;
