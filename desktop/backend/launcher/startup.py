"""A small native startup window; no WebView or app-core import required."""

from __future__ import annotations

import os
import threading
import time
import re
from collections.abc import Callable
from types import SimpleNamespace


class StartupCancelled(Exception):
    pass


class StartupWindow:
    def __init__(self, log: Callable[[str], None] = lambda _message: None):
        self.log = log
        self.cancelled = threading.Event()
        self._close = threading.Event()
        self._activate = threading.Event()
        self._ready = threading.Event()
        self.events = SimpleNamespace(shown=self._ready)
        self._message = "正在检查安装文件，请稍后…"
        self._target = 12
        self._finish = threading.Event()
        self._shown_logo = threading.Event()
        self._thread = None
        self._form = None

    def update(self, message: str) -> None:
        step = re.search(r"(\d+)/(\d+)", message)
        target = (94 if "主界面" in message else 44+int(44*int(step[1])/max(1,int(step[2]))) if step
                  else 42 if "Agent" in message else 30 if "环境" in message else 16)
        self._target = max(self._target, min(94, target))
        self._message = message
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
        form = timer = None
        try:
            from pathlib import Path
            import math
            import random
            import sys
            from System import Array, Byte
            from System.IO import MemoryStream
            from System.Drawing import Bitmap, ColorTranslator, Font, FontStyle, Icon, Size, SolidBrush
            from System.Windows.Forms import (
                Application, Form, FormBorderStyle, FormStartPosition, Timer,
                FormWindowState, PictureBox, DockStyle, SystemInformation,
            )

            Application.EnableVisualStyles()
            form = Form()
            self._form = form
            form.Text = "Yanami Sub · 准备启动"
            width, height = 460, 132
            form.ClientSize = Size(width, height)
            form.FormBorderStyle = FormBorderStyle.FixedDialog
            form.StartPosition = FormStartPosition.CenterScreen
            form.MaximizeBox = form.MinimizeBox = False
            color = ColorTranslator.FromHtml
            form.BackColor = color("#0D0D0F")
            panel = PictureBox()
            panel.Dock = DockStyle.Fill
            form.Controls.Add(panel)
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
            fonts = [Font("Microsoft YaHei UI", 13, FontStyle.Bold), Font("Microsoft YaHei UI", 9),
                     Font("Segoe UI Black", 24), Font("Segoe UI", 22, FontStyle.Bold)]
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

            def paint(_sender, event):
                g = event.Graphics
                g.Clear(color("#0D0D0F"))
                from System.Drawing.Drawing2D import GraphicsPath
                outline = GraphicsPath()
                for x,y,angle in [(5,5,180),(width-43,5,270),(width-43,height-43,0),(5,height-43,90)]:
                    outline.AddArc(x,y,38,38,angle,90)
                outline.CloseFigure()
                g.SetClip(outline)
                outline.Dispose()
                if landed is not None:
                    g.FillRectangle(brushes[3],0,0,width,height)
                    if logo is not None:
                        g.DrawImage(logo, 111, 38, 56, 56)
                    g.DrawString("Yanami Sub", fonts[3], brushes[0], 178., 43.)
                    return
                if reduced:
                    g.FillRectangle(brushes[3],0,0,width,height)
                    g.FillRectangle(brushes[2], 0, height-5, int(width*progress/100), 5)
                else:
                    g.DrawImageUnscaled(texture, int((progress/100-1)*width), 0)
                g.DrawString("正在启动", fonts[0], brushes[0], 29., 36.)
                g.DrawString(self._message[:22], fonts[1], brushes[1], 30., 72.)
                number = f"{int(progress)}%"
                g.DrawString(number, fonts[2], brushes[0], float(width-28-g.MeasureString(number,fonts[2]).Width), 40.)

            panel.Paint += paint

            def tick(_sender, _event):
                nonlocal progress, last, landed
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
                    elif now-landed >= (.18 if reduced else .48):
                        self._shown_logo.set()
                if self._activate.is_set():
                    self._activate.clear()
                    form.WindowState = FormWindowState.Normal
                    form.Show()
                    form.Activate()

            def closed(_sender, _event):
                if not self._close.is_set():
                    self.cancelled.set()

            form.Shown += lambda _sender, _event: self._ready.set()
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
            if timer is not None:
                timer.Dispose()
            if form is not None:
                form.Dispose()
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
