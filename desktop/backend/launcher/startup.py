"""A small native startup window; no WebView or app-core import required."""

from __future__ import annotations

import os
import threading
import time
import re
import json
from pathlib import Path
import sys
from collections.abc import Callable
from types import SimpleNamespace


def _startup_font_dir() -> Path:
    if not getattr(sys, "frozen", False):
        return Path(__file__).resolve().parents[2] / "frontend/public/fonts"
    app = Path(sys.executable).resolve().parent / "app"
    version = json.loads((app / "current.json").read_text(encoding="utf-8-sig"))["current"]
    if not isinstance(version, str) or not re.fullmatch(r"[0-9][0-9a-zA-Z.-]*", version):
        raise ValueError("Invalid app version")
    return app / "versions" / version / "desktop/frontend/out/fonts"


class StartupCancelled(Exception):
    pass


def startup_language() -> str:
    """Read the saved UI language before importing the runtime or desktop bridge."""
    import json
    from desktop.backend.launcher.instance import instance_domain

    try:
        prefs = json.loads((instance_domain() / "settings.json").read_text(encoding="utf-8-sig"))
        language = prefs.get("ui", {}).get("language")
        return language if language in ("en", "ja") else "zh"
    except (OSError, ValueError, AttributeError):
        return "zh"


def _shadow_window(form, radius):
    """Static per-pixel alpha behind the form. No focus, input or taskbar entry."""
    import ctypes as ct
    from ctypes import wintypes as wt
    from System.Drawing import Bitmap, Color, SolidBrush, Graphics
    from System.Drawing.Drawing2D import GraphicsPath, SmoothingMode
    from System.Drawing.Imaging import PixelFormat

    user = ct.WinDLL("user32", use_last_error=True)
    gdi = ct.WinDLL("gdi32", use_last_error=True)
    user.CreateWindowExW.restype = wt.HWND
    gdi.CreateCompatibleDC.restype = wt.HDC
    gdi.SelectObject.restype = wt.HANDLE
    # WS_EX_LAYERED | TRANSPARENT | TOOLWINDOW | NOACTIVATE, WS_POPUP.
    hwnd = user.CreateWindowExW(0x080800A0, "STATIC", "", 0x80000000,
                                0, 0, 0, 0, None, None, None, None)
    if not hwnd:
        raise ct.WinError(ct.get_last_error())
    handle = wt.HWND(hwnd)
    pad = 16
    size = wt.SIZE(form.Width + 2*pad, form.Height + 2*pad)
    try:
        bitmap = Bitmap(size.cx, size.cy, PixelFormat.Format32bppPArgb)
        graphics = Graphics.FromImage(bitmap)
        try:
            graphics.SmoothingMode = SmoothingMode.AntiAlias
            for spread in range(pad, 0, -1):
                path = GraphicsPath()
                brush = SolidBrush(Color.FromArgb(1 + (pad-spread)//2, 0, 0, 0))
                try:
                    d = 2 * (radius + spread)
                    left = pad-spread
                    right, bottom = size.cx-left-d, size.cy-left-d
                    for x,y,angle in ((left,left,180),(right,left,270),(right,bottom,0),(left,bottom,90)):
                        path.AddArc(x, y, d, d, angle, 90)
                    path.CloseFigure()
                    graphics.FillPath(brush, path)
                finally:
                    path.Dispose()
                    brush.Dispose()
            image = wt.HANDLE(bitmap.GetHbitmap(Color.FromArgb(0,0,0,0)).ToInt64())
        finally:
            graphics.Dispose()
            bitmap.Dispose()
        dc = wt.HDC(gdi.CreateCompatibleDC(None))
        previous = wt.HANDLE(gdi.SelectObject(dc, image))
        try:
            # AC_SRC_OVER, full opacity, per-pixel alpha.
            blend = (ct.c_ubyte*4)(0, 0, 255, 1)
            if not user.UpdateLayeredWindow(handle, None, None, ct.byref(size), dc,
                                            ct.byref(wt.POINT()), 0, ct.byref(blend), 2):
                raise ct.WinError(ct.get_last_error())
        finally:
            gdi.SelectObject(dc, previous)
            gdi.DeleteDC(dc)
            gdi.DeleteObject(image)

        def follow(*_args):
            if not form.Visible or form.WindowState.ToString() == "Minimized":
                user.ShowWindow(handle, 0)
                return
            user.SetWindowPos(handle, wt.HWND(form.Handle.ToInt64()), form.Left-pad,
                              form.Top-pad+4, 0, 0, 0x0051)  # show, no size/activation

        form.LocationChanged += follow
        form.VisibleChanged += follow
        form.Activated += follow
        follow()
    except Exception:
        user.DestroyWindow(handle)
        raise

    def dispose():
        form.LocationChanged -= follow
        form.VisibleChanged -= follow
        form.Activated -= follow
        user.DestroyWindow(handle)

    return dispose


class StartupWindow:
    def __init__(self, log: Callable[[str], None] = lambda _message: None):
        self.log = log
        self.cancelled = threading.Event()
        self._close = threading.Event()
        self._activate = threading.Event()
        self._ready = threading.Event()
        self.events = SimpleNamespace(shown=self._ready)
        self._language = startup_language()
        self._message = self._label("正在检查安装文件，请稍后…", "Checking files…", "ファイルを確認中…")
        self._target = 12
        self._finish = threading.Event()
        self._shown_logo = threading.Event()
        self._thread = None
        self._form = None

    def _label(self, zh: str, en: str, ja: str) -> str:
        return {"zh": zh, "en": en, "ja": ja}[self._language]

    def update(self, message: str) -> None:
        step = re.search(r"(\d+)/(\d+)", message)
        target = (94 if "主界面" in message else 44+int(44*int(step[1])/max(1,int(step[2]))) if step
                  else 42 if "Agent" in message else 30 if "环境" in message else 16)
        self._target = max(self._target, min(94, target))
        if target == 94:
            self._message = self._label(message, "Opening Yanami Sub…", "メイン画面を開いています…")
        elif step or "Agent" in message:
            suffix = f" {step[0]}" if step else ""
            self._message = self._label(message, "Checking CLI" + suffix, "Agent を確認中" + suffix)
        elif target == 30:
            self._message = self._label(message, "Preparing runtime…", "実行環境を準備中…")
        else:
            self._message = self._label(message, "Checking files…", "ファイルを確認中…")
        self.log(f"startup check: {message}")

    def start(self) -> None:
        if os.name != "nt":
            return
        try:
            import clr

            clr.AddReference("System.Windows.Forms")
            clr.AddReference("System.Drawing")
            from System.Threading import ApartmentState, Thread, ThreadStart

            self._thread = Thread(ThreadStart(self._run))
            self._thread.IsBackground = True
            self._thread.SetApartmentState(ApartmentState.STA)
            self._thread.Start()
            # Native UI failure must never become an application-start blocker.
            self._ready.wait(3)
        except Exception as error:
            self._ready.set()
            self.log(f"startup window unavailable: {type(error).__name__}: {error}")

    def _run(self) -> None:
        form = timer = shadow = None
        private_fonts = []
        try:
            import math
            import random
            from System import Array, Byte
            from System.IO import MemoryStream
            from System.Drawing import Bitmap, Color, Point, Region, ColorTranslator, Font, FontStyle, Icon, Size, SolidBrush
            from System.Windows.Forms import (
                Application, Form, FormBorderStyle, FormStartPosition, Timer,
                Button, FlatStyle, Keys, MouseButtons, Cursors, FormWindowState, PictureBox, DockStyle, SystemInformation,
            )

            Application.EnableVisualStyles()
            # Load privately, never install fonts into Windows. The splash may
            # precede snapshot repair or run against an older app directory.
            def face(name, fallback):
                try:
                    from System.Drawing.Text import PrivateFontCollection
                    collection = PrivateFontCollection()
                    private_fonts.append(collection)
                    collection.AddFontFile(str(_startup_font_dir() / f"HarmonyOS_Sans_{name}.ttf"))
                    return collection.Families[0]
                except Exception:
                    return fallback

            regular = face("SC_Regular", "Microsoft YaHei UI")
            heavy = face("Black", "Segoe UI Black")
            form = Form()
            self._form = form
            form.Text = "Yanami Sub · " + self._label("准备启动", "Starting", "起動中")
            width, height = 460, 132
            form.FormBorderStyle = getattr(FormBorderStyle, "None")
            form.ClientSize = Size(width, height)
            form.KeyPreview = True
            from System.Drawing.Drawing2D import GraphicsPath
            outline = GraphicsPath()
            diameter = 38
            for x,y,angle in ((0,0,180),(width-diameter,0,270),
                              (width-diameter,height-diameter,0),(0,height-diameter,90)):
                outline.AddArc(x, y, diameter, diameter, angle, 90)
            outline.CloseFigure()
            form.Region = Region(outline)
            outline.Dispose()
            form.StartPosition = FormStartPosition.CenterScreen
            form.MaximizeBox = form.MinimizeBox = False
            color = ColorTranslator.FromHtml
            form.BackColor = color("#0D0D0F")
            panel = PictureBox()
            panel.Dock = DockStyle.Fill
            form.Controls.Add(panel)
            cancel = Button()
            cancel.Text = "×"
            cancel.AccessibleName = self._label("取消启动", "Cancel startup", "起動をキャンセル") + " (Esc)"
            cancel.Font = Font(regular, 13)
            cancel.FlatStyle = FlatStyle.Flat
            cancel.FlatAppearance.BorderSize = 0
            cancel.FlatAppearance.MouseOverBackColor = color("#3B425A")
            cancel.ForeColor = color("#DEE5FF")
            cancel.BackColor = color("#202433")
            cancel.Cursor = Cursors.Hand
            cancel.Size = Size(30, 30)
            cancel.Location = Point(width-40, 8)
            circle = GraphicsPath()
            circle.AddEllipse(0, 0, 30, 30)
            cancel.Region = Region(circle)
            circle.Dispose()
            cancel.Visible = False
            panel.Controls.Add(cancel)
            cancel.Click += lambda *_: form.Close()

            def keyboard(_sender, event):
                if event.KeyCode == Keys.Escape:
                    event.Handled = True
                    form.Close()
                elif event.KeyCode == Keys.Tab:
                    cancel.Visible = True
                    cancel.Focus()
                    event.Handled = True

            def drag(_sender, event):
                if event.Button == MouseButtons.Left:
                    import ctypes
                    user = ctypes.WinDLL("user32")
                    user.ReleaseCapture()
                    user.SendMessageW(ctypes.c_void_p(form.Handle.ToInt64()), 0xA1, 2, 0)

            form.KeyDown += keyboard
            panel.MouseDown += drag
            panel.MouseEnter += lambda *_: setattr(cancel, "Visible", True)

            def leave(*_):
                if not panel.ClientRectangle.Contains(panel.PointToClient(form.MousePosition)):
                    cancel.Visible = False

            panel.MouseLeave += leave
            cancel.MouseLeave += leave
            path = (Path(sys._MEIPASS) if getattr(sys,"frozen",False) else Path(__file__).resolve().parents[2]/"assets") / "yanami-sub.ico"
            import struct
            logo = logo_stream = None
            if path.is_file():
                form.Icon = Icon(str(path), 64, 64)
                raw = path.read_bytes()
                for entry in range(6, 6 + 16 * int.from_bytes(raw[4:6], "little"), 16):
                    length, offset = struct.unpack_from("<II", raw, entry+8)
                    if raw[entry] == 64 and raw[offset:offset+4] == b"\x89PNG":
                        logo_stream = MemoryStream(Array[Byte](raw[offset:offset+length]))
                        logo = Bitmap(logo_stream)
                        break
            reduced = not SystemInformation.IsMenuAnimationEnabled
            brushes = [SolidBrush(color(c)) for c in ("#FAFAFF","#D6E2FF","#335DCC","#13141C")]
            fonts = [Font(regular, 13, FontStyle.Bold), Font(regular, 9),
                     Font(heavy, 24), Font(heavy, 22)]
            # A single reusable 24-bit texture, with its horizon at x=width.
            rng = random.Random(42)
            pixels = bytearray()
            for y in range(height):
                edge = int(7*((y-height/2)/(height/2))**2)
                pixels.extend(bytes((34,13,9))*(width-140-edge))
                for x in range(-140,20):
                    glow = math.exp(min(0,x)/39) if x<=0 else .23*math.exp(-x/6)
                    rim = math.exp(-abs(x)/1.35)
                    grain = rng.randrange(-2,3)
                    pixels.extend(min(255,int(base+glow*gain+rim*shine)+grain) for base,gain,shine in
                                  ((34,203,36),(13,108,81),(9,63,91)))
                pixels.extend(bytes((28,20,19))*(width-20+edge))
            header = struct.pack("<2sIHHIIiiHHIIiiII", b"BM",54+len(pixels),0,0,54,40,width*2,height,1,24,0,len(pixels),0,0,0,0)
            stream = MemoryStream(Array[Byte](header+pixels))
            texture = Bitmap(stream)
            progress = 0.
            last = time.monotonic()
            landed = None
            reveal = 0.

            def paint(_sender, event):
                g = event.Graphics
                g.Clear(color("#0D0D0F"))
                if landed is not None:
                    g.FillRectangle(brushes[3],0,0,width,height)
                    if logo is not None:
                        g.DrawImage(logo, 111, 38, 56, 56)
                    g.DrawString("Yanami Sub", fonts[3], brushes[0], 178., 43.)
                    if not reduced and reveal < 1:
                        veil = SolidBrush(Color.FromArgb(int(255*(1-reveal)**2),19,20,28))
                        g.FillRectangle(veil,0,0,width,height)
                        veil.Dispose()
                    return
                if reduced:
                    g.FillRectangle(brushes[3],0,0,width,height)
                    g.FillRectangle(brushes[2], 0, height-5, int(width*progress/100), 5)
                else:
                    g.DrawImageUnscaled(texture, int((progress/100-1)*width), 0)
                g.DrawString(self._label("正在启动", "Starting", "起動中"), fonts[0], brushes[0], 29., 36.)
                g.DrawString(self._message[:22], fonts[1], brushes[1], 30., 72.)
                number = f"{int(progress)}%"
                g.DrawString(number, fonts[2], brushes[0], float(width-28-g.MeasureString(number,fonts[2]).Width), 40.)

            panel.Paint += paint

            def tick(_sender, _event):
                nonlocal progress, last, landed, reveal
                now = time.monotonic()
                if self._close.is_set():
                    form.Close()
                    return
                goal = 100 if self._finish.is_set() else self._target
                if progress != goal:
                    progress += (goal-progress)*(1-math.exp(-12*(now-last)))
                    if reduced or goal-progress < .4:
                        progress = goal
                    panel.AccessibleName = f"{self._message} {int(progress)}%"
                    panel.Invalidate()
                last = now
                if progress == 100:
                    if landed is None:
                        landed = now
                        panel.Invalidate()
                    if not reduced and reveal < 1:
                        reveal = min(1., (now-landed)/.18)
                        panel.Invalidate()
                    if now-landed >= (.18 if reduced else .48):
                        self._shown_logo.set()
                if self._activate.is_set():
                    self._activate.clear()
                    form.WindowState = FormWindowState.Normal
                    form.Show()
                    form.Activate()

            def closed(_sender, _event):
                if not self._close.is_set():
                    self.cancelled.set()
                self._shown_logo.set()

            def shown(*_args):
                nonlocal shadow
                try:
                    shadow = _shadow_window(form, diameter//2)
                except Exception as error:
                    self.log(f"startup shadow unavailable: {error}")
                self._ready.set()

            form.Shown += shown
            form.FormClosed += closed
            timer = Timer()
            timer.Interval = 15
            timer.Tick += tick
            timer.Start()
            Application.Run(form)
            for resource in [*fonts, *brushes, texture, stream, logo, logo_stream]:
                if resource is not None:
                    resource.Dispose()
        except Exception as error:
            self.log(f"startup window failed: {type(error).__name__}: {error}")
        finally:
            self._ready.set()
            if shadow is not None:
                shadow()
            if timer is not None:
                timer.Dispose()
            if form is not None:
                form.Dispose()
            for collection in private_fonts:
                collection.Dispose()
            self._form = None

    def show(self) -> None:
        self._activate.set()

    def restore(self) -> None:
        self.show()

    def finish(self) -> None:
        if self._form is not None:
            self._finish.set()
            self._shown_logo.wait(1.2)
        self.close()

    def close(self) -> None:
        self._close.set()

    def check_cancelled(self) -> None:
        if self.cancelled.is_set():
            raise StartupCancelled()
