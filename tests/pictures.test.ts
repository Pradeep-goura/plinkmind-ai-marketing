// Every post gets a real picture. When no source has one, making it fails with the reasons instead of a plain design.
import "./helpers/storage";
import { afterEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { findPicture, requirePicture } from "@/media/pictures";
import { clearOpenverseCache } from "@/media/openverse";

const stub = process.env.OPENVERSE_URL!;
afterEach(() => {
  process.env.OPENVERSE_URL = stub;
  clearOpenverseCache();
});

describe("pictures", () => {
  it("finds a free public-domain photo without any key, and saves it as PNG", async () => {
    const pic = await findPicture({ prompt: "x", width: 1080, height: 1350 });
    expect(pic.source).toMatch(/Openverse/);
    expect((await sharp(pic.data!).metadata()).format).toBe("png");
  });

  it("will not settle for a plain design when no source has a picture", async () => {
    process.env.OPENVERSE_URL = "http://127.0.0.1:9";
    await expect(requirePicture({ prompt: "engineer with a VR headset", width: 1080, height: 1350, ai: false }, 2, 1)).rejects.toThrow(/No picture could be found, so nothing was made with a plain background/);
  });
});

describe("an image provider that refuses", () => {
  it("says plainly when the account is out of credits, and keeps other errors as they are", async () => {
    const { refusal } = await import("@/media/images");
    const empty = '{ "error": { "message": "You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings" } }';
    expect(refusal("The image provider", 429, empty).message).toBe("The image provider has no credits left. Add credits to that account, or choose another image provider in Settings.");
    expect(refusal("Hugging Face", 402, "").message).toMatch(/no credits left/);
    expect(refusal("The image provider", 429, "Rate limit reached").message).toBe("The image provider returned an error (429): Rate limit reached");
  });
});
