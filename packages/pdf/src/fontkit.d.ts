declare module "fontkit" {
  export interface FontBBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  export interface Glyph {
    id: number;
    advanceWidth: number;
    codePoints: number[];
  }

  export interface FontSubset {
    includeGlyph(glyph: Glyph | number): number;
    encode(): Uint8Array;
  }

  export interface Font {
    postscriptName: string;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    bbox: FontBBox;
    italicAngle?: number;
    capHeight?: number;
    hasGlyphForCodePoint(codePoint: number): boolean;
    glyphForCodePoint(codePoint: number): Glyph;
    createSubset(): FontSubset;
  }

  export function create(buffer: Uint8Array): Font;
}
