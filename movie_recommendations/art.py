"""Draws placeholder posters and actor portraits, so no image files are needed."""
import base64
import hashlib
from html import escape


def _uri(svg):
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()


def _lines(points, color, width=3, opacity=1):
    return "".join(f'<line x1="{a}" y1="{b}" x2="{c}" y2="{d}" stroke="{color}" '
                   f'stroke-width="{width}" opacity="{opacity}"/>' for a, b, c, d in points)


SCENES = {
    "harbour": ("#0b1d3a", "#1d4e6f", '<circle cx="215" cy="90" r="38" fill="#f4e9c1"/>'
                '<path d="M40 290h190l-30 42H70z" fill="#060a12"/><path d="M110 290v-70h50v70z" fill="#060a12"/>'
                + _lines([(30, y, 270, y) for y in (345, 362, 381)], "#7fb4c9", 3, .4)),
    "rain": ("#12343b", "#2d6a6a", '<path d="M60 230a90 70 0 01180 0z" fill="#e50914"/>'
             '<path d="M150 230v95" stroke="#111" stroke-width="7"/>'
             + _lines([(x, y, x - 12, y + 34) for x in range(30, 300, 34) for y in (40, 120, 300)], "#cfe", 2, .5)),
    "space": ("#05030f", "#2b1455", '<circle cx="150" cy="210" r="72" fill="#d9603b"/>'
              '<ellipse cx="150" cy="210" rx="125" ry="32" fill="none" stroke="#f6d5a8" stroke-width="7" '
              'transform="rotate(-18 150 210)"/>'
              + "".join(f'<circle cx="{(i * 79) % 290 + 5}" cy="{(i * 47) % 340 + 8}" r="2" fill="#fff"/>' for i in range(30))),
    "kites": ("#f08a4b", "#7a2a55", '<path d="M110 80l45 55-45 65-45-65z" fill="#ffd166"/>'
              '<path d="M215 170l30 38-30 45-30-45z" fill="#19857b"/>'
              + _lines([(110, 200, 150, 390), (215, 253, 170, 390)], "#fff", 2)),
    "city": ("#14062e", "#8a1253", "".join(
        f'<rect x="{x}" y="{y}" width="46" height="{390 - y}" fill="#0a0612"/>'
        f'<rect x="{x + 9}" y="{y + 16}" width="9" height="12" fill="#3df5ff"/>'
        f'<rect x="{x + 27}" y="{y + 46}" width="9" height="12" fill="#ff3d9a"/>'
        for x, y in ((6, 200), (58, 140), (110, 230), (162, 100), (214, 180), (262, 245)))),
    "stadium": ("#0d3b2a", "#8fae4a", '<circle cx="190" cy="180" r="46" fill="#b3121b"/>'
                '<path d="M168 141q28 39 0 78M212 141q-28 39 0 78" stroke="#fff" stroke-width="4" fill="none"/>'
                + _lines([(60, 250, 60, 360), (80, 250, 80, 360), (100, 250, 100, 360)], "#f3e2b3", 8)),
    "mountain": ("#f2a65a", "#3b3b6d", '<path d="M0 390L120 130l55 100 35-55 90 215z" fill="#171a33"/>'
                 '<path d="M120 130l-28 61 26-13 17 21 15-17z" fill="#fff"/>'),
    "signal": ("#08211f", "#0f5e57", "".join(
        f'<circle cx="150" cy="190" r="{r}" fill="none" stroke="#6ff2c8" stroke-width="3" opacity="{1 - r / 170}"/>'
        for r in (30, 60, 90, 120, 150)) + '<path d="M150 190l-40 190h80z" fill="#03100f"/>'),
    "road": ("#6aa9d8", "#e8a15a", '<path d="M0 260l80-90 60 70 70-110 90 130v130H0z" fill="#5a3d44"/>'
             '<path d="M135 250h30l95 140H40z" fill="#1c1c20"/>' + _lines([(150, 270, 150, 295), (150, 320, 150, 360)], "#ffd166", 6)),
    "sea": ("#f5b7a5", "#173f5f", '<circle cx="150" cy="170" r="55" fill="#fff1d6"/>'
            + "".join(f'<path d="M0 {y}q38 -22 75 0t75 0t75 0t75 0v{400 - y}H0z" fill="#0d2b45" opacity=".55"/>' for y in (220, 265, 310))),
}


def poster(movie):
    if movie.get("poster"):
        return movie["poster"]
    top, bottom, shapes = SCENES[movie.get("scene") or "signal"]
    words = movie["title"].upper().split()[:6]
    half = (len(words) + 1) // 2
    title = "".join(f'<text x="150" y="{y}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" '
                    f'font-size="28" letter-spacing="2" fill="#fff">{escape(" ".join(part))}</text>'
                    for y, part in ((405, words[:half]), (436, words[half:])))
    return _uri(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450">'
                f'<linearGradient id="g" x2="0" y2="1"><stop stop-color="{top}"/><stop offset="1" stop-color="{bottom}"/></linearGradient>'
                f'<rect width="300" height="450" fill="url(#g)"/>{shapes}'
                f'<rect y="370" width="300" height="80" fill="#000" opacity=".72"/>{title}</svg>')


def portrait(name):
    """An illustrated portrait; the same name always gives the same one."""
    n = hashlib.md5(name.encode()).digest()
    bg = ["#7a1620", "#1f4e79", "#2f6b4f", "#6b3f7a", "#8a5a1d"][n[0] % 5]
    skin = ["#f1c7a3", "#d9a176", "#b97c55", "#8d5a3b"][n[1] % 4]
    hair = ["#14100f", "#33201a", "#5a3420"][n[2] % 3]
    shirt = ["#111827", "#e5e7eb", "#b91c1c", "#0f766e"][n[3] % 4]
    back = '<path d="M55 95q0-62 45-62t45 62v70H55z" fill="{}"/>'.format(hair) if n[4] % 2 else ""
    return _uri(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="{bg}"/>{back}'
                f'<path d="M35 200q5-55 65-55t65 55z" fill="{shirt}"/><rect x="87" y="120" width="26" height="32" fill="{skin}"/>'
                f'<ellipse cx="100" cy="95" rx="36" ry="43" fill="{skin}"/>'
                f'<path d="M62 95q-4-52 40-50t36 48q-12-4-18-24q-20 22-58 26z" fill="{hair}"/>'
                f'<circle cx="86" cy="98" r="4" fill="#222"/><circle cx="114" cy="98" r="4" fill="#222"/>'
                f'<path d="M87 117q13 10 26 0" stroke="#6b2b2b" stroke-width="3" fill="none"/></svg>')
