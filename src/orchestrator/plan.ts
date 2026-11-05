// Turns a Commander response into a safe plan: known agents, valid order, no cycles, limited size.
import { z } from "zod";

export const planTaskSchema = z.object({
  key: z.string().min(1),
  agent_id: z.string().min(1),
  title: z.string().min(1),
  instructions: z.string().min(1),
  depends_on: z.array(z.string()).default([]),
  review: z.boolean().default(false),
});

export const planSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("answer"), reply: z.string().min(1) }),
  z.object({
    mode: z.literal("workflow"),
    title: z.string().min(1),
    create_campaign: z
      .object({
        name: z.string().min(1),
        objective: z.string().default(""),
        audience: z.string().default(""),
        market: z.string().default(""),
        channels: z.array(z.string()).default([]),
        kpis: z.string().default(""),
      })
      .nullish(),
    tasks: z.array(planTaskSchema).min(1),
  }),
]);

export type PlanTask = z.infer<typeof planTaskSchema>;
export type Plan = z.infer<typeof planSchema>;

/** Throws a readable error if the plan cannot run safely. */
export function validatePlanTasks(tasks: PlanTask[], allowedAgentIds: string[], maxTasks: number) {
  if (tasks.length > maxTasks) throw new Error(`The plan has ${tasks.length} tasks, more than the limit of ${maxTasks}.`);
  const keys = new Set<string>();
  for (const t of tasks) {
    if (keys.has(t.key)) throw new Error(`The task key "${t.key}" is used twice.`);
    keys.add(t.key);
    if (!allowedAgentIds.includes(t.agent_id)) throw new Error(`Task "${t.key}" uses an unknown or disabled agent: "${t.agent_id}".`);
  }
  for (const t of tasks) {
    for (const d of t.depends_on) {
      if (!keys.has(d)) throw new Error(`Task "${t.key}" depends on "${d}", which does not exist.`);
      if (d === t.key) throw new Error(`Task "${t.key}" depends on itself.`);
    }
  }
  // Kahn's algorithm: if some tasks can never become ready, the plan has a cycle.
  const waiting = new Map(tasks.map((t) => [t.key, new Set(t.depends_on)]));
  let progress = true;
  while (waiting.size && progress) {
    progress = false;
    for (const [key, deps] of waiting) {
      if (deps.size === 0) {
        waiting.delete(key);
        progress = true;
        for (const other of waiting.values()) other.delete(key);
      }
    }
  }
  if (waiting.size) throw new Error(`The plan has a circular dependency involving: ${[...waiting.keys()].join(", ")}.`);
}

export function plannerPrompt(agents: { id: string; name: string; role: string }[], maxTasks: number) {
  return `Decide how to handle the user's message.

If it is a question or conversation that needs no specialist work, return:
{"mode":"answer","reply":"your answer in Markdown"}

If it asks for marketing work, return a plan:
{"mode":"workflow","title":"short name","create_campaign":null,"tasks":[{"key":"research","agent_id":"research","title":"...","instructions":"exact, self-contained instructions","depends_on":[],"review":false}]}

Rules:
- Use only these agents:
${agents.map((a) => `  ${a.id}: ${a.name} (${a.role})`).join("\n")}
- Use the fewest tasks that do the job, at most ${maxTasks}. Simple requests may need one or two.
- depends_on lists the keys whose results a task needs. Their outputs are handed to that task automatically, so do not repeat work.
- Set "review": true for tasks that produce publishable copy or a final creative asset.
- Do not add a consolidation task. You consolidate the results yourself afterwards.
- If the user asks for a whole campaign, fill create_campaign with {"name","objective","audience","market","channels":[],"kpis"} using only details stated by the user or clearly labeled as proposed.
- Sales negotiation, deal closing and pipeline management are out of scope. Say so with mode "answer".
- Follow the language the user writes in.
Return only the JSON object.`;
}
