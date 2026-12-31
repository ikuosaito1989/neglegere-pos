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
    for _ in range(5):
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
                y = int(re.findall(r"\d+", targets[labels[0]])[-1])
                if y >= height * 0.81:
                    swipe()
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


def swipe():
    x = str(width // 2)
    shell("input", "swipe", x, str(height * 7 // 10), x, str(height * 3 // 10), "455")


tap("設定", "商品", "バーコード", "レジ", "売上")
tap("バックアップ")
locate("全データを保存")
shell("input", "keyevent", "KEYCODE_BACK")
locate("バックアップ", "データ管理")
