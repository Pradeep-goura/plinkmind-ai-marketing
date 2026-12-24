// Only the parts of opentype.js 2 that the app uses. The package has no types of its own.
declare module "opentype.js" {
  export type Path = { toPathData(decimals?: number): string };
  export type Glyph = { advanceWidth?: number; getPath(x: number, y: number, size: number): Path };
  export type Font = {
    unitsPerEm: number;
    charToGlyphIndex(char: string): number;
    charToGlyph(char: string): Glyph;
    getKerningValue(left: Glyph, right: Glyph): number;
  };
  export function parse(data: ArrayBuffer): Font;
}
