import { ApiError, route } from "@/lib/api";
import { getContentOrThrow } from "@/services/content";
import { downloadResponse, markdownToDocx, markdownToHtml } from "@/services/export";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const format = req.nextUrl.searchParams.get("format") ?? "md";
  const item = await getContentOrThrow(id);
  switch (format) {
    case "md":
      return downloadResponse(`# ${item.title}\n\n${item.body}`, "text/markdown; charset=utf-8", `${item.title}.md`);
    case "txt":
      return downloadResponse(`${item.title}\n\n${item.body}`, "text/plain; charset=utf-8", `${item.title}.txt`);
    case "html":
      return downloadResponse(markdownToHtml(item.title, item.body), "text/html; charset=utf-8", `${item.title}.html`);
    case "docx":
      return downloadResponse(new Uint8Array(await markdownToDocx(item.title, item.body)), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", `${item.title}.docx`);
    default:
      throw new ApiError(400, "Choose md, txt, html or docx.", "VALIDATION");
  }
});
