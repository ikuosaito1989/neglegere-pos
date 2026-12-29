"""Extract noun/base-word readings from kuromoji 0.1.2's licensed IPADIC data.
Supply its extracted package directory (npm pack kuromoji@0.1.2).
The sorted gzip output is deterministic and does not contain user data.
"""
import gzip
import re
import sys
from collections import defaultdict
from pathlib import Path
import struct
import unicodedata

source = Path(sys.argv[1])
features = gzip.decompress((source / "dict/tid_pos.dat.gz").read_bytes())
records = gzip.decompress((source / "dict/tid.dat.gz").read_bytes())
readings = defaultdict(dict)
for offset in range(0, len(records) - 9, 10):
    _, _, cost, position = struct.unpack_from("<hhhi", records, offset)
    if not 0 <= position < len(features):
        continue
    end = features.find(b"\x00", position)
    if end < 0:
        continue
    fields = features[position:end].decode("utf-8").split(",")
    if len(fields) != 10:
        continue
    word, part, subtype, _, _, _, _, base, reading, _ = fields
    if not re.search(r"[\u3400-\u9fff]", word) or not re.fullmatch(r"[ァ-ヶー]+", reading):
        continue
    if part not in ("名詞", "接頭詞") and word != base:
        continue
    # Different inflections and names can collide. Common noun readings are
    # preferred to proper nouns; at most three genuine variants per spelling.
    word = unicodedata.normalize("NFKC", word)
    reading = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in reading)
    if "\t" in word or "\n" in word:
        continue
    score = (subtype == "固有名詞", cost, reading)
    previous = readings[word].get(reading)
    if previous is None or score < previous:
        readings[word][reading] = score

output = "\n".join(word + "\t" + ",".join(sorted(options, key=options.get)[:3])
                   for word, options in sorted(readings.items()))
target = Path("public/readings/ipadic-readings-v1.txt.gz")
target.write_bytes(gzip.compress(output.encode(), compresslevel=9, mtime=0))
print(len(readings), len(output.encode()), target.stat().st_size)
