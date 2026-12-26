type Env = Record<string, string | undefined>;
export function stagingEnv(own: Env, others: Env[], base?: Env): Env;
export function stagingProblem(own: Env, others: Env[]): string | null;
