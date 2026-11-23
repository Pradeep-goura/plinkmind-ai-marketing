export declare const STUB_VIDEO_KEY: string;
export declare function startStubVideo(video: Buffer): Promise<{
  url: string;
  requests: { method: string; path: string; query?: string; headers: Record<string, string | string[] | undefined>; body: any }[];
  jobs: Map<string, { checks: number; prompt: string }>;
  busy: { zhipu: number };
  close: () => Promise<void>;
}>;
