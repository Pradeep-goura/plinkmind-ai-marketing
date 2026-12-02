export declare const TAVILY_KEY: string;
export declare function startStubGrowth(): Promise<{
  url: string;
  smtpPort: number;
  requests: { method: string; path: string; query: string; headers: Record<string, string | string[] | undefined>; body: any }[];
  mails: { from: string; to: string[]; raw: string }[];
  state: { tavilyFail: number; overpassBusy: boolean };
  close: () => Promise<void>;
}>;
