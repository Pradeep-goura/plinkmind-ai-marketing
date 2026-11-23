// AI creators: fictional, photorealistic presenters for UGC-style ads.
// They are always labelled "AI-generated", never look like a real person, and never claim personal results.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { AiCreator } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { generateAiImage } from "@/media/images";
import { createFileResource } from "@/services/resources";
import { aiJson, asText } from "./ai";
import { getProject } from "./generate";
import { agentLog } from "./log";

export const MAX_CREATORS = 8;

const creatorsSchema = z.object({
  creators: z
    .array(z.object({ name: z.unknown().transform(asText), persona: z.unknown().transform(asText), look: z.unknown().transform(asText), style: z.unknown().transform(asText), voice: z.unknown().transform(asText) }))
    .min(1)
    .max(MAX_CREATORS),
});

async function saveCreators(projectId: string, creators: AiCreator[]) {
  const db = await getDb();
  await db.update(schema.adProjects).set({ creators, updatedAt: new Date() }).where(eq(schema.adProjects.id, projectId));
}

/** Designs presenters that suit the researched audiences. */
export async function generateCreators(projectId: string, count: number) {
  const p = await getProject(projectId);
  if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
  if (p.creators.length + count > MAX_CREATORS) throw new ApiError(400, `A brand can have up to ${MAX_CREATORS} AI creators. Delete some first.`, "LIMIT");
  await agentLog(p.id, `Designing ${count} AI creator(s) for ${p.research ? "the researched audiences" : "the brand's audience"}`);
  const out = await aiJson({
    purpose: "AI creators",
    temperature: 0.9,
    schema: creatorsSchema,
    system: `You design fictional on-camera presenters for short UGC-style ads. They will be generated as photorealistic AI people.
Rules:
- Entirely fictional. Never resemble, name or reference a real person, celebrity or influencer.
- Adults only, at least 25 years old in appearance.
- Diverse and believable for the audience, without stereotypes.
- "look" is a precise visual description for an image model: age range, face, hair, skin tone, build, clothing and setting. It must be detailed enough that the same person can be drawn again.`,
    prompt: `Brand: ${p.brand.name}. ${p.brand.oneLiner}. Audience: ${p.brand.audience}.
Audiences from research: ${JSON.stringify(p.research?.personas.map((x) => ({ name: x.name, summary: x.summary })) ?? [])}
Existing creators (do not repeat them): ${p.creators.map((c) => c.name).join(", ") || "none"}

Return {"creators": [{"name": a first name, "persona": which audience they speak to, "look", "style": how they present, such as calm explainer or energetic, "voice": how they talk}]} with ${count} creator(s).`,
  });
  const fresh: AiCreator[] = out.creators.slice(0, count).map((c) => ({ id: randomUUID(), ...c, portraitResourceId: null }));
  await saveCreators(p.id, [...p.creators, ...fresh]);
  await agentLog(p.id, `Created AI creator(s): ${fresh.map((c) => c.name).join(", ")}. Every ad they appear in is labelled AI-generated.`, "done");
  return fresh;
}

/** Draws a portrait with the image provider, so the creator's face can be reviewed before any ad uses it. */
export async function makePortrait(projectId: string, creatorId: string) {
  const p = await getProject(projectId);
  const creator = p.creators.find((c) => c.id === creatorId);
  if (!creator) throw new ApiError(404, "AI creator not found.", "NOT_FOUND");
  const image = await generateAiImage(`Photorealistic smartphone-style portrait photo of a fictional person: ${creator.look}. Natural light, looking at the camera, head and shoulders. No text, no logos.`, 1024, 1280);
  const resource = await createFileResource({
    title: `AI creator: ${creator.name}`,
    description: `Portrait of a fictional AI-generated presenter for ${p.name}. Not a real person.`,
    category: "brand",
    trustLevel: "ai_draft",
    fileName: `creator.${image.extension}`,
    data: image.data,
    createdBy: "ads",
  });
  await saveCreators(p.id, p.creators.map((c) => (c.id === creatorId ? { ...c, portraitResourceId: resource.id } : c)));
  await agentLog(p.id, `Drew a portrait of ${creator.name}`, "done");
  return resource.id;
}

export async function updateCreator(projectId: string, creatorId: string, fields: Partial<Pick<AiCreator, "name" | "persona" | "look" | "style" | "voice">>) {
  const p = await getProject(projectId);
  if (!p.creators.some((c) => c.id === creatorId)) throw new ApiError(404, "AI creator not found.", "NOT_FOUND");
  // A changed look no longer matches the old portrait.
  await saveCreators(p.id, p.creators.map((c) => (c.id === creatorId ? { ...c, ...fields, portraitResourceId: fields.look && fields.look !== c.look ? null : c.portraitResourceId } : c)));
}

export async function deleteCreator(projectId: string, creatorId: string) {
  const p = await getProject(projectId);
  await saveCreators(p.id, p.creators.filter((c) => c.id !== creatorId));
}
