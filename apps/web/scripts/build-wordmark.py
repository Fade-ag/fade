"""Extract the FADE wordmark outlines (Archivo Expanded Black, shaped with HarfBuzz)
into src/components/brand/wordmark.json: SVG path data (y-down, baseline 0) per glyph + bounds.
Dev tool only; needs: pip install fonttools uharfbuzz. Output JSON is committed."""
import json, pathlib
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

root = pathlib.Path(__file__).resolve().parent.parent
font_path = root / "src/assets/fonts/ArchivoExpanded-Black.ttf"
out = root / "src/components/brand/wordmark.json"
TEXT, SIZE, TRACKING = "FADE", 100, -18  # tracking in font units

face = hb.Face(hb.Blob.from_file_path(str(font_path)))
hbfont = hb.Font(face)
buf = hb.Buffer(); buf.add_str(TEXT); buf.guess_segment_properties()
hb.shape(hbfont, buf, {"kern": True})
tt = TTFont(str(font_path)); gs = tt.getGlyphSet(); order = tt.getGlyphOrder()
scale = SIZE / tt["head"].unitsPerEm
fmt = lambda v: ("%.2f" % v).rstrip("0").rstrip(".")
x, parts = 0, []
bp = BoundsPen(gs)
for ch, info, pos in zip(TEXT, buf.glyph_infos, buf.glyph_positions):
    name = order[info.codepoint]
    xf = (scale, 0, 0, -scale, (x + pos.x_offset) * scale, -pos.y_offset * scale)
    pen = SVGPathPen(gs, ntos=fmt)
    gs[name].draw(TransformPen(pen, xf))
    gs[name].draw(TransformPen(bp, xf))
    parts.append({"char": ch, "d": pen.getCommands(), "x": round(x * scale, 2), "adv": round(pos.x_advance * scale, 2)})
    x += pos.x_advance + TRACKING
x1, y1, x2, y2 = bp.bounds
data = {"font": "Archivo Expanded Black (OFL)", "size": SIZE,
        "bounds": {"x1": round(x1, 2), "y1": round(y1, 2), "x2": round(x2, 2), "y2": round(y2, 2)},
        "d": " ".join(p["d"] for p in parts), "glyphs": parts}
out.write_text(json.dumps(data, separators=(",", ":")))
print("bounds", data["bounds"], "bytes", out.stat().st_size)
