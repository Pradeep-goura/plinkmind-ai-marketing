import { route } from "@/lib/api";
import { WORKFLOW_TEMPLATES } from "@/orchestrator/templates";

export const GET = route(async () => WORKFLOW_TEMPLATES.map(({ id, name, description }) => ({ id, name, description })));
