"""Exercise a fresh offline debug install through Android accessibility."""
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET

assert os.environ["ANDROID_SERIAL"] == "emulator-5556"


def shell(*args):
    return subprocess.check_output(["adb", "shell", *args], timeout=30)


def locate(*labels):
    for _ in range(7):
        shell("uiautomator", "dump", "/sdcard/pos.xml")
        tree = ET.fromstring(shell("cat", "/sdcard/pos.xml"))
        targets = {}
        for node in tree.iter("node"):
            for key in ("text", "content-desc"):
                name = node.get(key, "").strip()
                if name:
                    targets[name] = node.get("bounds")
        if all(label in targets for label in labels):
            if labels[0] == "バックアップ":
                bounds = targets[labels[0]]
                print("Backup coordinates", bounds, flush=True)
                left, top, right, bottom = map(int, re.findall(r"-?\d+", bounds))
                # WebView can expose off-screen elements at [0,0][0,0].
                if right <= left or bottom <= top or bottom > height * 0.8:
                    swipe()
                    continue
                if top < height * 0.16:
                    swipe(reverse=True)
                    continue
            print("Visible", *labels)
            return targets[labels[0]]
        if labels[0] == "バックアップ":
            swipe()
        time.sleep(1)
    raise AssertionError((labels, list(targets)[:50]))


def tap(label, *also_visible):
    bounds = locate(label, *also_visible)
    left, top, right, bottom = map(int, re.findall(r"\d+", bounds))
    shell("input", "tap", str((left + right) // 2), str((top + bottom) // 2))
    time.sleep(1)


width, height = map(int, re.findall(rb"\d+", shell("wm", "size"))[-2:])


def swipe(reverse=False):
    x = str(width // 2)
    start, end = str(height * 7 // 10), str(height * 4 // 10)
    if reverse:
        start, end = end, start
    shell("input", "swipe", x, start, x, end, "650")
    time.sleep(1)


# A fresh native install now intentionally shows the five-page first guide.
# Exercise the actual guide before entering the original offline smoke flow.
for page in range(1, 5):
    tap("次へ", "はじめてガイド", f"{page} / 5 ページ")
tap("はじめる", "はじめてガイド", "5 / 5 ページ")
tap("設定", "商品", "バーコード", "レジ", "売上")
swipe()
swipe()
tap("バックアップ")
locate("全データを保存")
shell("input", "keyevent", "KEYCODE_BACK")
locate("バックアップ", "データ管理")
