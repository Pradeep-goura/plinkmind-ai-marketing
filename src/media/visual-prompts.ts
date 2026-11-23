// How agents should write prompts for AI video, AI images and stock search.
// Generic prompts ("futuristic technology, abstract shapes") give generic results, so every agent that
// writes a visual prompt gets the same director-style rules.

export const VIDEO_PROMPT_GUIDE = `How to write "aiPrompt" for each scene (it is sent to an AI video model as one continuous shot):
- 40 to 70 words, written like a film director's shot description, in this order: subject and the action that moves, the setting, camera movement, framing and lens, lighting and mood, colour palette.
- Show the product's benefit happening in a real situation the audience recognises (for example a shopper trying on lipstick in a smart mirror in a bright store), never abstract shapes, glowing particles or generic "futuristic technology".
- Camera language that works: slow push-in, handheld close-up, smooth orbit, over-the-shoulder, top-down, macro detail, tracking shot.
- Lighting that works: soft window light, golden hour, bright clean retail lighting, moody neon accents. Name the colours, using the brand's colours where they fit.
- Vertical 9:16 framing with the subject in the upper two thirds, leaving the lower third calm for captions.
- One continuous shot, no cuts. No on-screen text, captions, logos, brand names, UI text or watermarks. No real, famous or identifiable people; "a young woman", "a store manager" is fine.
- The first scene is the hook: the most surprising or satisfying moment, with motion in the first second.`;

export const STOCK_QUERY_GUIDE = `"stockQuery": 2 to 4 plain English words to find real stock footage of the same moment on Pexels or Pixabay (for example "woman lipstick mirror", "retail store shopping", "smartphone augmented reality"). Concrete nouns and actions only, no brand names or adjectives like "futuristic".`;

export const IMAGE_PROMPT_GUIDE = `How to write "imagePrompt" (sent to an AI image model):
- 40 to 70 words, like a photographer's brief: the subject and what is happening, the setting, camera angle and lens (for example 50mm, shallow depth of field), lighting, colour palette, mood.
- Show a real person or situation from the audience's world getting the benefit, or a striking product close-up. Avoid abstract shapes and generic "technology" imagery.
- Leave clean space at the top or bottom for a short headline. No text, letters, logos, brand names or watermarks in the picture. No real, famous or identifiable people.`;

/** Finishing words added to every AI image prompt. */
export const IMAGE_PROMPT_SUFFIX = "Professional commercial photography, sharp focus, rich natural colour, high detail. No text, no letters, no logos, no watermarks.";
