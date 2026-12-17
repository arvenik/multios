"""MultiOS — macOS-подобный рабочий стол в окне.

Python-хост: открывает окно pywebview (WebView2) с интерфейсом из папки ui/
и проксирует вызовы JavaScript в Rust-ядро (multios-kernel.exe) по JSON-RPC.
"""

import json
import os
import shutil
import subprocess
import sys
import threading

import webview

APP_DIR = os.path.dirname(os.path.abspath(__file__))
UI_DIR = os.path.join(APP_DIR, "ui")
INDEX_HTML = os.path.join(UI_DIR, "index.html")

KERNEL_CANDIDATES = [
    os.path.join(APP_DIR, "kernel", "multios-kernel.exe"),
    os.path.join(APP_DIR, "multios-kernel.exe"),
    os.path.join(APP_DIR, "bin", "multios-kernel.exe"),
    # Готовая сборка, если проект запущен из-под папки, где Windows не даёт создавать файлы
    os.path.join(os.environ.get("USERPROFILE", os.path.expanduser("~")), "MultiOS-App", "kernel", "multios-kernel.exe"),
    os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "Temp", "gigatool", "osbuild", "target", "release", "multios-kernel.exe"),
]

CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


class Kernel:
    """Диалог с Rust-ядром: одна строка JSON — один ответ."""

    def __init__(self, exe_path: str):
        self.exe_path = exe_path
        self.proc = None
        self._lock = threading.Lock()
        self._next_id = 0

    def start(self):
        self.proc = subprocess.Popen(
            [self.exe_path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
            cwd=APP_DIR,
            creationflags=CREATE_NO_WINDOW,
        )

    def call(self, method: str, params=None):
        if self.proc is None or self.proc.poll() is not None:
            return {"ok": False, "error": "Ядро не запущено"}
        with self._lock:
            self._next_id += 1
            req_id = self._next_id
            line = json.dumps(
                {"id": req_id, "method": method, "params": params or {}},
                ensure_ascii=False,
            )
            try:
                self.proc.stdin.write(line + "\n")
                self.proc.stdin.flush()
                raw = self.proc.stdout.readline()
            except Exception as exc:  # noqa: BLE001
                return {"ok": False, "error": f"Ошибка связи с ядром: {exc}"}
            if not raw:
                return {"ok": False, "error": "Ядро закрыло соединение"}
            try:
                resp = json.loads(raw)
            except json.JSONDecodeError:
                return {"ok": False, "error": "Некорректный ответ ядра"}
            out = {"ok": bool(resp.get("ok"))}
            if resp.get("ok"):
                out["result"] = resp.get("result")
            else:
                out["error"] = resp.get("error") or "Неизвестная ошибка"
            return out

    def stop(self):
        if self.proc is None:
            return
        try:
            self.proc.stdin.close()
        except Exception:  # noqa: BLE001
            pass
        try:
            self.proc.wait(timeout=2)
        except Exception:  # noqa: BLE001
            self.proc.kill()


_window_ref = {"win": None}


class Api:
    """Мост, который виден в JS как window.pywebview.api.

    pywebview при инжекте обходит все публичные атрибуты объекта, поэтому
    ссылку на окно храним вне экземпляра (иначе он пытается рекурсивно
    сериализовать окно и его нативные объекты).
    """

    def __init__(self, kernel: Kernel):
        self.kernel = kernel

    def call(self, method, params=None):
        if not isinstance(params, dict):
            params = {}
        return self.kernel.call(str(method), params)

    def win_minimize(self):
        if _window_ref["win"] is not None:
            _window_ref["win"].minimize()
        return {"ok": True}

    def win_toggle_max(self):
        win = _window_ref["win"]
        if win is None:
            return {"ok": False}
        try:
            win.toggle_fullscreen()
            return {"ok": True}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}

    def win_close(self):
        if _window_ref["win"] is not None:
            _window_ref["win"].destroy()
        return {"ok": True}

    def open_root_folder(self):
        try:
            root = os.path.join(os.environ.get("USERPROFILE", os.path.expanduser("~")), "MultiOS")
            os.makedirs(root, exist_ok=True)
            if os.name == "nt":
                os.startfile(root)  # noqa: S606
            return {"ok": True, "path": root}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}

    def open_ide(self, rel_path=""):
        """Открыть VS Code на папке проекта внутри ~/MultiOS."""
        try:
            base = os.path.join(os.environ.get("USERPROFILE", os.path.expanduser("~")), "MultiOS")
            target = os.path.normpath(os.path.join(base, str(rel_path).lstrip("/")))
            if not target.startswith(os.path.normpath(base)):
                return {"ok": False, "error": "Путь вне рабочей папки"}
            os.makedirs(os.path.dirname(target) if os.path.isfile(target) or "." in os.path.basename(target) else target, exist_ok=True)
            code = shutil.which("code") or shutil.which("code.cmd")
            if not code:
                return {"ok": False, "error": "VS Code не найден в PATH"}
            subprocess.Popen([code, target], shell=False, creationflags=CREATE_NO_WINDOW)
            return {"ok": True, "path": target}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}

    def git_info(self, rel_path=""):
        """Краткая информация о git-репозитории для папки внутри ~/MultiOS."""
        try:
            base = os.path.join(os.environ.get("USERPROFILE", os.path.expanduser("~")), "MultiOS")
            target = os.path.normpath(os.path.join(base, str(rel_path).lstrip("/")))
            if not target.startswith(os.path.normpath(base)):
                return {"ok": False, "error": "Путь вне рабочей папки"}
            git = shutil.which("git")
            if not git:
                return {"ok": False, "error": "git не найден в PATH"}

            def run(*args):
                out = subprocess.run([git, "-C", target, *args], capture_output=True, text=True, timeout=10)
                return out.stdout.strip()

            branch = run("rev-parse", "--abbrev-ref", "HEAD")
            if not branch:
                return {"ok": False, "error": "Папка не является git-репозиторием"}
            status = run("status", "--porcelain")
            changed = len([x for x in status.splitlines() if x.strip()])
            last = run("log", "-1", "--pretty=%s")
            return {"ok": True, "branch": branch, "changed": changed, "last": last or "—"}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}


def find_kernel() -> str | None:
    for path in KERNEL_CANDIDATES:
        if os.path.isfile(path):
            return path
    return None


def main():
    exe = find_kernel()
    if exe is None:
        msg = (
            "Не найдено Rust-ядро multios-kernel.exe.\n\n"
            "Ожидается один из путей:\n  " + "\n  ".join(KERNEL_CANDIDATES)
        )
        print(msg, file=sys.stderr)
        try:
            import tkinter
            from tkinter import messagebox

            root = tkinter.Tk()
            root.withdraw()
            messagebox.showerror("MultiOS", msg)
            root.destroy()
        except Exception:  # noqa: BLE001
            pass
        sys.exit(1)

    kernel = Kernel(exe)
    kernel.start()
    api = Api(kernel)

    # Перетаскивать окно можно только за сам элемент с классом pywebview-drag-region,
    # а не за кнопки внутри него.
    webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True

    storage = os.path.join(
        os.environ.get("LOCALAPPDATA") or os.environ.get("TEMP", APP_DIR), "MultiOS", "webview"
    )
    os.makedirs(storage, exist_ok=True)

    window = webview.create_window(
        "MultiOS",
        url=INDEX_HTML,
        js_api=api,
        width=1280,
        height=820,
        min_size=(980, 640),
        frameless=True,
        easy_drag=False,
        background_color="#000000",
        confirm_close=False,
        text_select=True,
    )
    _window_ref["win"] = window

    try:
        webview.start(
            private_mode=False,
            storage_path=storage,
            debug=bool(os.environ.get("MULTIOS_DEBUG")),
        )
    finally:
        kernel.stop()


if __name__ == "__main__":
    main()
