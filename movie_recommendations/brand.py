"""The Leep logo (small circle orbiting the big one) and the two colour themes."""
import base64

from PIL import Image, ImageDraw

BRAND = "Leep"

COLOURS = {
    "dark": {"bg": "#0b0f1a", "side": "#0d1322", "card": "#1b1f2c", "soft": "#242a3a", "border": "#262f4a",
             "text": "#e8eaf0", "muted": "#8e97b0", "accent": "#3b76e0", "link": "#6ea2f5",
             "on-accent": "#ffffff", "selected": "#1c2946", "hero": "#111a33", "ring": "#ffffff",
             "glow": "rgba(40,80,200,.75)"},
    "light": {"bg": "#f8f5f0", "side": "#f2eee6", "card": "#fdfaf5", "soft": "#efe9de", "border": "#e4dccc",
              "text": "#15130f", "muted": "#5f5a50", "accent": "#bfa453", "link": "#85691c",
              "on-accent": "#15130f", "selected": "#f3ead0", "hero": "#f4ecd9", "ring": "#1a1b26",
              "glow": "rgba(0,0,0,.28)"},
}

# Streamlit's own controls are built for the dark theme, so light mode has to recolour them.
LIGHT_CONTROLS = """
:root {color-scheme: light;}
.stApp, :is(.stApp, [data-testid="stDialog"]) p, :is(.stApp, [data-testid="stDialog"]) label, :is(.stApp, [data-testid="stDialog"]) li, :is(.stApp, [data-testid="stDialog"]) h1, :is(.stApp, [data-testid="stDialog"]) h2, :is(.stApp, [data-testid="stDialog"]) h3, [data-testid="stDialog"] [role="dialog"] * {color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) [data-testid="stCaptionContainer"] p {color: var(--lp-muted);}
:is(.stApp, [data-testid="stDialog"]) button[data-testid="stBaseButton-secondary"], :is(.stApp, [data-testid="stDialog"]) button[data-testid="stBaseButton-pills"] {
    background: var(--lp-card); border-color: var(--lp-border); color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) button[data-testid="stBaseButton-pillsActive"] {background: var(--lp-selected); border-color: var(--lp-accent);}
:is(.stApp, [data-testid="stDialog"]) button[data-testid="stBaseButton-pillsActive"] p {color: var(--lp-link);}
:is(.stApp, [data-testid="stDialog"]) div[data-baseweb="input"], :is(.stApp, [data-testid="stDialog"]) div[data-baseweb="base-input"], :is(.stApp, [data-testid="stDialog"]) div[data-baseweb="textarea"],
:is(.stApp, [data-testid="stDialog"]) div[data-baseweb="select"] > div, :is(.stApp, [data-testid="stDialog"]) [data-testid="stTextInputRootElement"],
:is(.stApp, [data-testid="stDialog"]) [data-testid="stTextAreaRootElement"] {background: var(--lp-card); border-color: var(--lp-border);}
:is(.stApp, [data-testid="stDialog"]) input, :is(.stApp, [data-testid="stDialog"]) textarea {background: transparent; color: var(--lp-text); -webkit-text-fill-color: var(--lp-text);
    caret-color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) input::placeholder, :is(.stApp, [data-testid="stDialog"]) textarea::placeholder {color: var(--lp-muted); -webkit-text-fill-color: var(--lp-muted);}
[data-testid="stDialog"] div:has(> section[role="dialog"]) {background: var(--lp-bg);}
:is(.stApp, [data-testid="stDialog"]) button[data-variant="pills"] {background: var(--lp-card); border-color: var(--lp-border); color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) button[data-variant="pills"][data-selected="true"] {background: var(--lp-selected); border-color: var(--lp-accent);}
:is(.stApp, [data-testid="stDialog"]) button[data-variant="pills"][data-selected="true"] p {color: var(--lp-link);}
[data-testid="stDialog"] :is(h2, p, strong, button[aria-label="Close"], button[aria-label="Close"] *) {color: var(--lp-text);}
[data-testid="stDialog"] button[data-testid^="stBaseButton-primary"] p {color: var(--lp-on-accent);}
:is(.stApp, [data-testid="stDialog"]) [data-testid="stAlertContainer"] {background: var(--lp-selected); color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) [data-testid="stExpander"] details, :is(.stApp, [data-testid="stDialog"]) [data-testid="stExpander"] summary,
:is(.stApp, [data-testid="stDialog"]) [data-testid="stStatusWidget"] {background: var(--lp-card); color: var(--lp-text);}
:is(.stApp, [data-testid="stDialog"]) header[data-testid="stHeader"] button, :is(.stApp, [data-testid="stDialog"]) [data-testid="stExpandSidebarButton"] * ,
:is(.stApp, [data-testid="stDialog"]) [data-testid="stSidebarCollapseButton"] * {color: var(--lp-text);}
"""


def theme_css(mode):
    values = "".join(f"--lp-{name}: {value};" for name, value in COLOURS[mode].items())
    pills = ('.stApp button[data-variant="pills"][data-selected="true"] {border-color: var(--lp-accent); '
             'background: var(--lp-selected);}.stApp button[data-variant="pills"][data-selected="true"] p {color: var(--lp-link);}')
    return f":root {{{values}}}" + pills + (LIGHT_CONTROLS if mode == "light" else "")


def logo(mode, size):
    """The logo as an <img>. The animation lives inside the picture, so it spins wherever it is used."""
    ring = COLOURS[mode]["ring"]
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<style>.orbit{{transform-origin:50px 50px;animation:spin 4s linear infinite}}
@keyframes spin{{to{{transform:rotate(360deg)}}}}
@media (prefers-reduced-motion:reduce){{.orbit{{animation:none}}}}</style>
<g fill="none" stroke="{ring}" stroke-width="3.6"><circle cx="50" cy="50" r="38"/>
<g class="orbit"><circle cx="88" cy="50" r="8.5"/></g></g></svg>"""
    data = base64.b64encode(svg.encode()).decode()
    return (f'<img class="orbit-logo" src="data:image/svg+xml;base64,{data}" width="{size}" height="{size}" '
            f'alt="{BRAND} logo">')


def favicon():
    """Still version of the logo for the browser tab."""
    image = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, 255, 255), radius=56, fill="#0b0f1a")
    draw.ellipse((48, 48, 204, 204), outline="white", width=14)
    draw.ellipse((172, 98, 232, 158), outline="white", width=12)
    return image