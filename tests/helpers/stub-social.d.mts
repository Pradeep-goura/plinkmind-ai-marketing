export declare const WA_TOKEN: string;
export declare const META_TOKEN: string;
export declare const LI_TOKEN: string;
export declare const DEVTO_KEY: string;
export declare const GH_TOKEN: string;
export declare function startStubSocial(): Promise<{
  url: string;
  requests: { method: string; path: string; headers: Record<string, any>; body: any; size: number }[];
  state: { ghFiles: Map<string, { sha: string; content: Buffer; branch: string; message: string }>; waWindowClosed: boolean; igFail: boolean; hordeCensored: boolean; hordeChecks: number; igStatusChecks: number; nextId: number; waMedia: Map<string, number> };
  close: () => Promise<void>;
}>;
