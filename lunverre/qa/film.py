"""Render the 32-second Lunverre film from preview.mjs frames and a local original score."""
import bisect
import functools
import json
import math
import os
from pathlib import Path
import subprocess
import sys

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

cv.setNumThreads(5)
root = Path("build/tour")
data = json.loads((root / "timeline.json").read_text())
actions, stamps = data["actions"], data["frames"]
clicks = [(a["t"], np.array(a["xy"])) for a in actions if a["xy"]]
W, H, fps = 1920, 1080, 60
# Pose: time, magnification, yaw, pitch, roll, optical centre x and y.
poses = np.array([
    (1.3, .46, -44, 13, -7, 1150, 750), (2.9, .88, -15, 5, -2, 955, 572),
    (4.3, 1.17, 5, -3, 1, 909, 615), (5.95, .94, 13, 3, 1, 974, 592),
    (7.5, 1.12, -9, 2, -1.5, 848, 612), (9, 1.055, -12, -2, -.8, 866, 570),
    (10, .875, 3, -5, .2, 968, 579), (10.95, 1.25, 4, 0, .4, 963, 574),
    (12.08, 1.32, -3, 0, -.2, 946, 540), (13.47, .84, 19, 3, 2, 940, 569),
    (14.91, 1.08, 5, 0, .5, 944, 561), (16.05, 1.25, -5, 1, -.4, 541, 699),
    (17.18, 1.24, -8, 0, -.5, 507, 672), (18.12, .88, -14, -4, -2, 970, 580),
    (19.57, 1.42, 3, 1, .2, 954, 790), (20.64, 1.44, 5, 1, .6, 957, 766),
    (22, .89, 15, 5, 2, 978, 595), (23.3, 1.05, -5, 0, -.6, 944, 602),
    (24.5, .9, 8, 3, .8, 968, 583), (25.62, 1.16, 5, -2, .5, 1018, 643),
    (27.3, 1.018, -6, 3, -.9, 960, 588), (28.22, .82, -19, 5, -2.6, 923, 539),
    (29.48, .43, -49, -10, -6, 737, 475)
], float)
chapters = [
    (1.9, "Вся коллекция на одном экране"),
    (5.45, "Сравните три варианта"),
    (12.62, "Назначьте свою цену"),
    (17.75, "Мгновенный поиск по Ctrl + K"),
    (21.5, "Изучите активность по часам"),
    (24.37, "Настройте «Обзор» под себя"),
    (28.57, "")
]


def smooth(x):
    x = float(np.clip(x, 0, 1))
    return x*x*(3-2*x)


def pose(t):
    # Non-uniform Hermite interpolation keeps velocity continuous at keyframes.
    i = max(0, min(len(poses)-2, bisect.bisect(poses[:, 0], t)-1))
    a, b = poses[i:i+2]
    u, v = poses[max(0, i-1)], poses[min(i+2, len(poses)-1)]
    dt = b[0]-a[0]
    f = float(np.clip((t-a[0])/dt, 0, 1))
    return (a+(b-a)*smooth(f)+dt*f*(1-f)*((1-f)*(b-u)/(b[0]-u[0])-f*(v-a)/(v[0]-a[0])))[1:]


def project(t):
    scale, yaw, pitch, roll, x, y = pose(t)
    a, b, c = np.radians([yaw, pitch, roll])
    ca, cb, cc = np.cos([a, b, c])
    sa, sb, sc = np.sin([a, b, c])
    r = np.array([[cc, -sc, 0], [sc, cc, 0], [0, 0, 1.]]) @ np.array(
        [[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]]) @ np.array([[1., 0, 0], [0, cb, -sb], [0, sb, cb]])
    z = 2300/scale

    def points(xyz):
        q = (xyz-[800, 500, 0]) @ r.T
        return (q[:, :2]*2300/(z+q[:, 2:])+[x, y]).astype("float32")
    return points


# Geometry of the rounded glass screen and its bevel.
outline = []
for k, (cx, cy) in enumerate([(1573, 973), (27, 973), (27, 27), (1573, 27)]):
    for angle in np.linspace(k*np.pi/2, (k+1)*np.pi/2, 16):
        outline.append([cx+26*np.cos(angle), cy+26*np.sin(angle), 0])
outline = np.array(outline)
rect = np.float32([[0, 0, 0], [1600, 0, 0], [1600, 1000, 0], [0, 1000, 0]])
ygrid, xgrid = np.mgrid[-1:1:270j, -1:1:480j].astype(np.float32)
idcards = [cv.imread(str(root/f"ident{i}.png"), -1) for i in [0, 1]]


def studio(t):
    # Animated strip lights and deep charcoal cyclorama.
    p = .32*math.sin(t*.32)
    d = .66*ygrid+.39*xgrid+.35*np.sin(1.7*xgrid+t*.25)-p
    a = 5+42*np.exp(-2*(xgrid-.6+p)**2-1.6*(ygrid+.72)**2)
    a += 25*np.exp(-4*(xgrid+.85+p)**2-2*(ygrid-.5)**2)
    a += 40*np.exp(-8*(d+.85)**2)+13*np.exp(-48*(d-.7)**2)
    a += 8*np.cos(60*d+2*t)*np.exp(-22*(d+.85)**2)
    return cv.resize(np.dstack((a*1.08, a*1.01, a)).astype("uint8"), (W, H), interpolation=cv.INTER_LINEAR)


def layer(im, asset, x, y, opacity=1):
    h, w = asset.shape[:2]
    dest = im[y:y+h, x:x+w]
    mask = asset[:, :, 3:].astype("float32")*(opacity/255)
    dest[:] = dest*(1-mask)+asset[:, :, :3]*mask


@functools.lru_cache(maxsize=12)
def caption(i):
    surface = Image.new("RGBA", (W, 104))
    d = ImageDraw.Draw(surface)
    font = lambda s: ImageFont.truetype("C:/Windows/Fonts/seguisb.ttf", s)
    d.text((93, 46), chapters[i][1], font=font(36), fill="white", anchor="lm")
    d.text((1827, 48), "L U N V E R R E     /     0"+str(i+1), font=font(20), fill="#e1e2e5", anchor="rm")
    return cv.cvtColor(np.array(surface), cv.COLOR_RGBA2BGRA)


@functools.lru_cache(maxsize=4)
def screen(index):
    image = cv.imread(str(root/f"{index}.jpg"))
    assert image.shape == (1000, 1600, 3)
    return image


def cursor(t):
    xy = np.array([1140., 714.])
    opacity = smooth((t-2.8)/.45)
    pulse = 0
    for beat, target in clicks:
        length = np.linalg.norm(target-xy)
        duration = min(.89, .36+length*.00049)
        a = smooth((t-beat+.03+duration)/duration)
        arc = np.array([target[1]-xy[1], xy[0]-target[0]])*.07
        xy = xy+a*(target-xy)+arc*4*a*(1-a)
        if 0 <= t-beat < .39:
            pulse = (t-beat)/.39
        if beat > t:
            break
    for start, end in [(10.45, 12.52), (15.42, 20.8), (27.74, 34)]:
        opacity *= 1-smooth((t-start)/.35)*smooth((end-t)/.35)
    return xy, pulse, opacity


def draw_cursor(im, point, t):
    xy, pulse, opacity = cursor(t)
    if opacity < .001:
        return
    x, y = point(np.array([[*xy, 0.]]))[0]
    left, top = int(x)-52, int(y)-52
    if not (0 <= left < W-104 and 0 <= top < H-104):
        return
    dest = im[top:top+104, left:left+104]
    plane = cv.resize(dest, (416, 416))
    tip = np.array([x-left, y-top])*4
    if pulse:
        over = plane.copy()
        cv.circle(over, tuple(np.int32(tip)), int(47+112*smooth(pulse)), (255,)*3, 7, cv.LINE_AA)
        cv.addWeighted(over, .88*(1-pulse), plane, .12+.88*pulse, 0, plane)
    poly = np.array([[0, 0], [1, 32], [8, 25], [14, 38], [21, 35], [15, 22], [25, 22]])
    poly = np.int32(tip+poly*(4-.85*math.sin(math.pi*min(1, pulse*1.9))))
    cv.polylines(plane, [poly], True, (5,)*3, 16, cv.LINE_AA)
    cv.fillPoly(plane, [poly], (255,)*3, cv.LINE_AA)
    cv.addWeighted(cv.resize(plane, (104, 104), interpolation=cv.INTER_AREA), opacity, dest, 1-opacity, 0, dest)


def frame(t):
    im = studio(t)
    opacity = smooth((t-1.57)/.66)*smooth((29.25-t)/.83)
    if opacity:
        base = im.copy() if opacity < 1 else None
        point = project(t)
        mat = cv.getPerspectiveTransform(rect[:, :2].copy(), point(rect))
        index = 0
        for j, a in enumerate(actions):
            if a["t"] > t:
                break
            limit = actions[j+1]["time"]-.014 if j+1 < len(actions) else stamps[-1]
            index = bisect.bisect(stamps, min(limit, a["time"]+t-a["t"]))-1
        face = point(outline)
        back = point(outline+[0, 0, 12])
        shadow = np.zeros((270, 480), np.uint8)
        cv.fillConvexPoly(shadow, np.int32((back+[0, 44])/4), 220)
        shadow = cv.GaussianBlur(shadow, (53, 53), 12)
        im = cv.multiply(im, cv.cvtColor(cv.resize(255-shadow, (W, H)), cv.COLOR_GRAY2BGR), scale=1/255)
        cv.fillConvexPoly(im, np.int32(back), (60, 59, 57), cv.LINE_AA)
        cv.polylines(im, [np.int32(back)], True, (125, 122, 120), 1, cv.LINE_AA)
        mapped = cv.warpPerspective(screen(index), mat, (W, H), borderMode=cv.BORDER_REPLICATE)
        mask = np.zeros((H, W), np.uint8)
        cv.fillConvexPoly(mask, np.int32(face), 255)
        cv.copyTo(mapped, mask, im)
        cv.polylines(im, [np.int32(face*16)], True, (123, 122, 120), 1, cv.LINE_AA, 4)
        cv.polylines(im, [np.int32(face[33:63]*16)], False, (225, 222, 220), 1, cv.LINE_AA, 4)
        draw_cursor(im, point, t)
        if base is not None:
            im = cv.addWeighted(im, opacity, base, 1-opacity, 0)
        for i, (start, name) in enumerate(chapters[:-1]):
            if start <= t < chapters[i+1][0]:
                u, v = smooth((t-start)/.3), smooth((chapters[i+1][0]-t)/.23)
                sh = im[:150]
                sh[:] = cv.multiply(sh, cv.cvtColor(np.repeat(np.clip(np.linspace(-61, 255, 150), 32, 255).astype("uint8")[:, None], W, 1), cv.COLOR_GRAY2BGR), scale=1/255)
                layer(im, caption(i), 0, int(4+14*(1-u)), u*v)
                break
    for i, fade in enumerate([smooth(t/.48)*smooth((2.02-t)/.52), smooth((t-28.78)/.73)*smooth((32-t)/.44)]):
        if fade:
            s = (1.045-.094*math.exp(-t*1.7)) if not i else 1+.02*(t-29)
            logo = cv.resize(idcards[i], None, fx=s, fy=s, interpolation=cv.INTER_CUBIC)
            layer(im, logo, (W-logo.shape[1])//2, (H-logo.shape[0])//2+int(21*(1-fade)), fade)
    return im


if "--proof" in sys.argv:
    stills = [cv.resize(frame(t), (480, 270), interpolation=cv.INTER_AREA) for t in
              [1, 2.45, 4.1, 6, 7.6, 9.18, 10.02, 11.6, 13.5, 15.9, 18.1, 20, 22.1, 25.6, 28.36, 30]]
    cv.imwrite("build/proof.jpg", np.vstack([np.hstack(stills[i:i+4]) for i in range(0, 16, 4)]))
else:
    score = sys.argv[1]
    out = "dist/Lunverre-3.0.0-Preview.mp4"
    proc = subprocess.Popen([os.environ.get("FFMPEG", "ffmpeg"), "-v", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "1920x1080", "-r", str(fps), "-i", "-",
        "-i", score, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-threads", "6",
        "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        "-c:a", "aac", "-b:a", "256k", "-af", "afade=t=out:st=31.4:d=0.6", "-t", "32", out], stdin=subprocess.PIPE)
    for n in range(32*fps):
        proc.stdin.write(frame(n/fps).tobytes())
    proc.stdin.close()
    if proc.wait():
        raise SystemExit("Failed to render")
