export declare const STUB_META_TOKEN: string;
export declare function startStubMeta(): Promise<{
  url: string;
  requests: { method: string; path: string; version?: string; params: Record<string, any> }[];
  objects: Map<string, { type: string; params: Record<string, any> }>;
  state: { insights: any[]; failCreative: boolean; videoChecks: number; adLibrary: boolean; imagePrompts: string[] };
  close: () => Promise<void>;
}>;
