"""Regenerate print subsets from the pinned OFL font with fontTools + Brotli.

Cairo PDF derives ToUnicode from the embedded font's cmap. A joined glyph
normally has no scalar cmap entry. A ligature followed by a multiple
substitution retains the joined outline and emits the original scalar glyphs.
A scalar that occurs once paints the entire outline. The other width-carrying glyphs
complete its advance and its selectable Unicode text. No duplicate text layer.
"""
import base64
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
import hashlib
import io
import json
from pathlib import Path
from zlib import compress

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen, RecordingPen
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / 'node_modules/@fontsource/noto-emoji/files/noto-emoji-emoji-400-normal.woff2'
OUTPUT = ROOT / 'src/render/joined-print.generated.ts'
font = TTFont(SOURCE)
cmap = font.getBestCmap()
reverse = {glyph: cp for cp, glyph in cmap.items()}
glyphs = font.getGlyphSet()
epoch = 2082844800  # 1970-01-01 in OpenType seconds
enc = lambda b: base64.b64encode(b).decode()

def template(target, pattern, owner, inp, start, extent, part):

    # Each scalar has a cmap glyph. The GSUB input/output pattern may reference
    # a slot more than once, e.g. a family sequence with several joiners.
    unique_count=max(pattern)+1
    name='PFJoined' + hashlib.sha256(f'{target}/{pattern}'.encode()).hexdigest()[:12]
    build = FontBuilder(font['head'].unitsPerEm, isTTF=True)
    slots = [f'g{i}' for i in range(unique_count)]
    order = ['.notdef', 'combined', *slots]
    build.setupGlyphOrder(order)
    build.setupCharacterMap({0xF0000 + 2*i: n for i,n in enumerate(slots)})
    tables = [t for t in build.font['cmap'].tables if t.format == 12]
    assert len(tables) == 1
    selector=CmapSubtable.newSubtable(14)
    selector.platformID=0;selector.platEncID=5;selector.language=0
    selector.cmap={}
    selector.uvsDict={0xfe0f:[(0xF0000+2*i,None) for i in range(unique_count)]}
    build.font['cmap'].tables = [selector,*tables]
    shapes = {n: TTGlyphPen(None).glyph() for n in order}
    metrics = {n: (0, 0) for n in order}
    advance = extent
    width=advance//len(pattern)
    owner_offset=start+pattern.index(owner)*width
    for i,n in enumerate(slots):
        scalar_advance=width+(advance-width*len(pattern) if i==owner else 0)
        metrics[n]=(scalar_advance,0)
        if i==owner:
            recording = DecomposingRecordingPen(glyphs)
            glyphs[target].draw(recording)
            pen=TTGlyphPen(None)
            out=TransformPen(pen,(1,0,0,1,-owner_offset,0))
            if part is None:
                recording.replay(out)
            else:
                # These four family glyphs only contain filled, same-winding
                # contours. Assign complete contours to two adjacent text runs.
                contour=RecordingPen()
                contour_index=0
                for op,args in recording.value:
                    getattr(contour,op)(*args)
                    if op in ('closePath','endPath'):
                        area=AreaPen(None)
                        contour.replay(area)
                        assert area.value < 0, 'Contour has a hole; review split'
                        if (contour_index==0)==(part==1):
                            contour.replay(out)
                        contour=RecordingPen()
                        contour_index+=1
            shapes[n]=pen.glyph()
            shapes[n].recalcBounds(None)
            metrics[n]=(metrics[n][0],shapes[n].xMin)
    build.setupGlyf(shapes)
    build.setupHorizontalMetrics(metrics)
    build.setupHorizontalHeader(ascent=font['hhea'].ascent, descent=font['hhea'].descent)
    build.setupNameTable({'familyName':name,'styleName':'Regular','fullName':name,'psName':name,
                          'copyright':font['name'].getDebugName(0) or 'Noto Emoji authors',
                          'licenseDescription':'SIL Open Font License, Version 1.1'})
    build.setupOS2(sTypoAscender=font['OS/2'].sTypoAscender,sTypoDescender=font['OS/2'].sTypoDescender,
                   usWinAscent=font['OS/2'].usWinAscent,usWinDescent=font['OS/2'].usWinDescent)
    build.setupPost()
    if len(pattern)>1:
        sequence=' '.join(slots[i] for i in pattern)
        rules=' '.join('sub '+' '.join(slots[i] for i in pattern2)+' by combined;' for pattern2 in dict.fromkeys([pattern,inp]))
        feature = 'languagesystem DFLT dflt; feature ccmp { lookup join { '+rules+' } join; lookup split { sub combined by '+sequence+'; } split; } ccmp;'
        addOpenTypeFeaturesFromString(build.font, feature)
    build.font['head'].created=build.font['head'].modified=epoch
    build.font.recalcTimestamp=False
    buf=io.BytesIO();build.save(buf)
    return enc(buf.getvalue())

targets = {}
for look in font['GSUB'].table.LookupList.Lookup:
    if look.LookupType != 4: continue
    for sub in look.SubTable:
        for first, matches in sub.ligatures.items():
            for match in matches:
                keys=[first,*match.Component]
                if cmap[0x200D] in keys and all(key in reverse for key in keys):
                    sequence=''.join(chr(reverse[key]) for key in keys)
                    targets.setdefault(sequence,match.LigGlyph)
# Restore standard presentation selectors the original GSUB receives only after
# its Unicode variation cmap resolves the base+selector pair.
vs=next(t for t in font['cmap'].tables if t.format==14)
allowed={chr(cp) for cp,_ in vs.uvsDict[0xfe0e]}
from itertools import combinations
for seq,target in list(targets.items()):
    bases=[i for i,c in enumerate(seq) if c in allowed]
    for n in range(1,len(bases)+1):
        for variant in combinations(bases,n):
            full=''.join(c+('\ufe0f' if i in variant else '') for i,c in enumerate(seq))
            targets.setdefault(full,target)
pool={}
index={}
def unique_owner(seq):
    return next((c for c in seq if seq.count(c)==1 and ord(c) not in (0x200D,0xFE0F)),None)

def add_segment(seq, target, start, width, part=None):
    unique=list(dict.fromkeys(seq))
    pattern=tuple(unique.index(c) for c in seq)
    owner=unique.index(unique_owner(seq))
    inp=tuple(i for i,c in zip(pattern,seq) if c!="\ufe0f")
    key=(target,pattern,owner,inp,start,width,part)
    if key not in pool:
        pool[key]=(len(pool),template(*key))
    return pool[key][0]

for seq,target in sorted(targets.items()):
    advance=glyphs[target].width
    if unique_owner(seq) is not None:
        index[seq]=add_segment(seq,target,0,advance)
    else:
        cut=next(i for i in range(2,len(seq)-1) if unique_owner(seq[:i]) and unique_owner(seq[i:]))
        offset=advance*cut//len(seq)
        index[seq]=[cut,add_segment(seq[:cut],target,0,offset,0),
                    add_segment(seq[cut:],target,offset,advance-offset,1)]
packed=lambda obj:enc(compress(json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode(),9))
batches=[]
values=[v[1] for v in pool.values()]
for i in range(0,len(values),16): batches.append(packed(values[i:i+16]))
OUTPUT.write_text('// Generated by tools/gen-joined-print.py from OFL Noto Emoji.\n'
    +'// Source WOFF2 SHA-256 '+hashlib.sha256(SOURCE.read_bytes()).hexdigest()+'\n'
    +'export const encodedIndex = '+json.dumps(packed(index))+';\n'
    +'export const encodedBatches = '+json.dumps(batches,separators=(',',':'))+';\n')
print(f'{len(index)} font-defined sequences, {len(pool)} distinct templates, {OUTPUT.stat().st_size} source bytes')
