#!/usr/bin/env python3
"""从 V19 单文件官网里抽出客户 logo（原图 + V19 用的裁剪框），供 build-atlas.js 拼图集。

用法：python3 -I extract-brands.py "<V19.html>" <输出目录>
输出：<输出目录>/NNN.png 与 <输出目录>/crops.json（id → {name, vb:[x,y,w,h]}）
跳过 001（创始人肖像），只取品牌墙里 <image href="data:..."> 引用的图。
"""
import base64
import json
import os
import re
import sys

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
html = open(src, encoding="utf-8").read()

crops = {}
for m in re.finditer(
    r'<svg viewBox="([^"]+)"[^>]*aria-label="([^"]*)"[^>]*>.*?'
    r'<image href="data:image/(\w+);base64,([^"]+)"',
    html,
    re.S,
):
    vb, label, ext, b64 = m.groups()
    data = base64.b64decode(b64)
    # 文件名用内容摘要前 8 位，重复运行结果稳定
    import hashlib

    digest = hashlib.md5(data).hexdigest()[:8]
    idx = len(crops) + 2  # 001 是肖像，品牌从 002 起
    name = f"{idx:03d}_{digest}.{ext}"
    with open(os.path.join(out, name), "wb") as f:
        f.write(data)
    crops[name] = {"id": idx, "name": label, "vb": [float(v) for v in vb.split()]}

json.dump(crops, open(os.path.join(out, "crops.json"), "w"), ensure_ascii=False, indent=1)
print(f"{len(crops)} 个 logo → {out}")
