"""probe.py：合成图验证——取样剔除高光 / 死黑，安全区落在平坦侧，光向指向亮侧，并与整稿主光对比。python dev/tests/test_probe.py"""
import sys, tempfile, os
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from PIL import Image, ImageDraw
import probe

def synth(path):
    W, H = 1280, 720; im = Image.new("RGB", (W, H)); d = ImageDraw.Draw(im)
    for x in range(W): v = int(30 + 190 * (1 - x / W)); d.line([(x, 0), (x, H)], fill=(v, int(v * .7), int(v * .4)))   # 左亮右暗的暖色渐变 → 光来自左（270°）
    for i in range(0, 700, 12): d.line([(660 + i % 600, 40 + i % 400), (700 + i % 500, 80 + i % 300)], fill=(40, 80, 120), width=5)   # 右半加纹理，左半保持平坦
    d.rectangle([5, 5, 60, 60], fill=(255, 255, 255)); d.rectangle([5, 650, 80, 715], fill=(0, 0, 0))                      # 高光与死黑，不得进入取样
    im.save(path)

with tempfile.TemporaryDirectory() as t:
    f = os.path.join(t, "a.png"); synth(f); r = probe.probe(f, "16:9", "1280x720", "#FFFFFF", "#C98A5A", "left")
    assert r["samples"] and all(s not in ("#FFFFFF", "#000000") for s in r["samples"]), r["samples"]
    assert r["text_safe_area"][0]["x"] < 50, r["text_safe_area"][0]
    assert r["light"]["verdict"] == "match" and abs(r["light"]["angle"] - 270) <= 20, r["light"]
    assert r["accept"]["measured"]["ratio"]["pass"] and r["accept"]["measured"]["resolution"]["pass"]
    assert probe.probe(f, deck_light="right")["light"]["verdict"] == "no-direction" or probe.probe(f, deck_light="right")["light"]["verdict"] == "mismatch"
    assert probe.probe(f, deck_light="right")["light"]["verdict"] == "mismatch"
    assert r["accept"]["human_only"] == ["主体正确", "材质可信", "结构无畸形"]
print("probe ok", r["samples"], r["text_safe_area"][0], r["light"])
