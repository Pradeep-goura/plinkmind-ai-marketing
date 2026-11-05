// Reusable workflows. They run with fixed steps and skip the planning AI call, which saves usage.
import type { PlanTask } from "./plan";

export type WorkflowTemplate = { id: string; name: string; description: string; createsCampaign: boolean; build: (objective: string) => PlanTask[] };

const step = (key: string, agent_id: string, title: string, instructions: string, depends_on: string[] = [], review = false): PlanTask => ({ key, agent_id, title, instructions, depends_on, review });

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "instagram-reel",
    name: "Instagram Reel package",
    description: "Research, angle, script, visuals, storyboard, publishing package and metrics",
    createsCampaign: false,
    build: (o) => [
      step("research", "research", "Research the audience and use case", `Objective: ${o}\nIdentify the target audience, customer pain point, main message and supporting evidence with sources.`),
      step("strategy", "strategy", "Define the angle", `Objective: ${o}\nUse the research to define the target viewer, content objective, core message and desired viewer action.`, ["research"]),
      step("script", "seo-content", "Write the script and caption", `Objective: ${o}\nWrite the Reel's opening hook, voice-over script, on-screen text, caption, keywords and hashtags.`, ["strategy"], true),
      step("visuals", "creative", "Prepare visual direction", `Objective: ${o}\nPrepare scene descriptions, shot list, text placement, brand styling instructions and image-generation prompts for the approved script.`, ["script"]),
      step("video", "video", "Build the storyboard", `Objective: ${o}\nTurn the script and visual direction into a complete production package. Fill video_plan with every scene.`, ["script", "visuals"]),
      step("social", "social", "Prepare the Instagram package", `Objective: ${o}\nPrepare the final Reel caption, cover text, call to action, hashtags, alternative hooks and a distribution plan.`, ["video"], true),
      step("metrics", "analytics", "Define success metrics", `Objective: ${o}\nDefine how to evaluate this Reel: reach, watch time, completion rate, shares, saves, profile visits, website clicks, plus future creative tests.`, ["social"]),
    ],
  },
  {
    id: "campaign",
    name: "Complete campaign",
    description: "Research, strategy, copy, creative, video, social, distribution and KPIs",
    createsCampaign: true,
    build: (o) => [
      step("research", "research", "Research audience and use cases", `Campaign objective: ${o}\nResearch the target audience, their problems, relevant use cases and competitors. Label assumptions and cite sources.`),
      step("strategy", "strategy", "Define positioning and angle", `Campaign objective: ${o}\nDefine audience segments, positioning, key messages, campaign angle and channel priorities.`, ["research"]),
      step("copy", "seo-content", "Write hooks, captions and keywords", `Campaign objective: ${o}\nWrite the core campaign copy: hooks, captions, a script and relevant keywords.`, ["strategy"], true),
      step("creative", "creative", "Prepare visual concepts", `Campaign objective: ${o}\nCreate visual concepts and image-generation prompts. Fill image_prompts.`, ["strategy", "copy"]),
      step("video", "video", "Plan the campaign Reel", `Campaign objective: ${o}\nCreate a Reel script and storyboard. Fill video_plan with every scene.`, ["copy", "creative"]),
      step("social", "social", "Assemble platform content", `Campaign objective: ${o}\nAssemble finished, platform-specific posts as separate deliverables.`, ["copy", "creative", "video"], true),
      step("distribution", "distribution", "Build the content calendar", `Campaign objective: ${o}\nCreate the publishing schedule and repurposing plan for the assets produced.`, ["social"]),
      step("metrics", "analytics", "Define KPIs and tests", `Campaign objective: ${o}\nDefine KPIs, tracking requirements, success criteria and A/B test ideas.`, ["strategy", "social"]),
    ],
  },
  {
    id: "seo-article",
    name: "SEO article package",
    description: "Keyword research, article, social repurposing and measurement",
    createsCampaign: false,
    build: (o) => [
      step("research", "research", "Research keywords and intent", `Objective: ${o}\nIdentify keyword opportunities, search intent, audience questions and content gaps. Label estimates as assumptions.`),
      step("article", "seo-content", "Write the article", `Objective: ${o}\nWrite the complete article with title tag, meta description, headings, FAQs and internal-link suggestions.`, ["research"], true),
      step("social", "social", "Repurpose for social", `Objective: ${o}\nTurn the article into platform-specific LinkedIn and Instagram posts as separate deliverables.`, ["article"]),
      step("metrics", "analytics", "Define success metrics", `Objective: ${o}\nDefine how to measure this article's search and engagement performance.`, ["article"]),
    ],
  },
];
