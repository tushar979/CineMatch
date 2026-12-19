"""Two small browser components: the card grid and the local storage keeper."""
import streamlit as st

GRID_CSS = """
.card[hidden],.person[hidden] {display:none;}
.grid.six {grid-template-columns:repeat(3,minmax(0,1fr));}
@media (min-width:1300px) {.grid.six {grid-template-columns:repeat(6,minmax(0,1fr));}}
@media (max-width:640px) {.grid.six {grid-template-columns:repeat(2,minmax(0,1fr));}}
.grid {display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:16px;
       font-family:var(--st-font); padding:6px 2px;}
.card {position:relative; display:flex; flex-direction:column; background:var(--lp-card); border:1px solid var(--lp-border);
       border-radius:12px; padding:10px; color:var(--lp-text); transition:transform .2s,border-color .2s;}
.card:hover,.card:focus-within {transform:translateY(-4px); border-color:var(--lp-accent);}
button {font:inherit; cursor:pointer;}
button:focus-visible {outline:3px solid var(--lp-text); outline-offset:2px;}
.open {background:none; border:0; padding:0; color:inherit; text-align:left;}
img {width:100%; aspect-ratio:2/3; object-fit:cover; border-radius:8px; display:block;}
.name {display:block; font-weight:700; margin-top:8px; line-height:1.3;}
.meta,.story {color:var(--lp-muted); font-size:13px; margin-top:3px; line-height:1.4;}
.meta b {color:var(--lp-link);}
.leep {color:var(--lp-link); font-weight:700; white-space:nowrap;}
.reason {color:var(--lp-link); font-size:12.5px; margin-top:6px;}
.heart {position:absolute; top:16px; right:16px; width:42px; height:42px; border-radius:50%;
        border:1px solid var(--lp-border); background:var(--lp-card); color:var(--lp-text); font-size:22px; line-height:1;}
.heart:hover {border-color:#E11D48; transform:scale(1.08);}
.heart[aria-pressed=true] {background:#E11D48; border-color:#E11D48;}
.trailer {margin-top:auto; min-height:40px; border-radius:20px; background:var(--lp-soft); color:var(--lp-text);
          border:1px solid var(--lp-border);}
.trailer:hover {border-color:var(--lp-accent); color:var(--lp-link);}
.meta,.reason {margin-bottom:8px;}
.remind {margin-top:6px; min-height:40px; border-radius:20px; background:none; color:var(--lp-link); border:1px solid var(--lp-accent);}
.story {margin-bottom:10px;}
.remind[aria-pressed=true] {background:var(--lp-accent); color:var(--lp-on-accent); font-weight:700;}
.people {grid-template-columns:repeat(auto-fill,minmax(130px,1fr));}
.person {background:var(--lp-card); border:2px solid var(--lp-border); border-radius:14px; padding:14px 8px; color:var(--lp-text);}
.person:hover {border-color:var(--lp-accent);}
.person[aria-pressed=true] {border-color:var(--lp-accent); background:var(--lp-selected);}
.person img {width:100px; height:100px; border-radius:50%; margin:0 auto 10px;}
@media (min-width:1600px) {
  .grid {grid-template-columns:repeat(auto-fill,minmax(215px,1fr)); gap:22px;}
  .name {font-size:18px;}
  .people {grid-template-columns:repeat(auto-fill,minmax(160px,1fr));}
}
@media (min-width:641px) and (max-width:1100px) {
  .grid {grid-template-columns:repeat(auto-fill,minmax(145px,1fr)); gap:12px;}
  .people {grid-template-columns:repeat(auto-fill,minmax(120px,1fr));}
}
@media (hover:none) {.card:hover {transform:none;}}
@media (max-width:640px) {
  .grid {grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px;}
  .card {padding:7px;}
}
@media (prefers-reduced-motion:reduce) {.card {transition:none;} .card:hover {transform:none;}}
/* Carousel: the same cards in one row that scrolls sideways. */
.rail {position:relative;}
.grid.carousel {--per:6; --gap:16px; display:flex; gap:var(--gap); overflow-x:auto; scroll-snap-type:x proximity;
                scroll-behavior:smooth; scrollbar-width:none; padding:6px 2px 10px;}
.grid.carousel::-webkit-scrollbar {display:none;}
.grid.carousel .card {flex:0 0 calc((100% - (var(--per) - 1) * var(--gap)) / var(--per)); min-width:0; scroll-snap-align:start;}
.arrow {position:absolute; top:38%; z-index:2; width:44px; height:44px; border-radius:50%; font-size:22px; line-height:1;
        background:var(--lp-card); color:var(--lp-text); border:1px solid var(--lp-border); box-shadow:0 2px 10px rgba(0,0,0,.35);}
.arrow:hover {border-color:var(--lp-accent); color:var(--lp-link);}
.arrow[hidden] {display:none;}
.arrow.prev {left:-10px;} .arrow.next {right:-10px;}
@media (max-width:1299px) {.grid.carousel {--per:5;}}
@media (max-width:1100px) {.grid.carousel {--per:4;}}
@media (max-width:760px) {.grid.carousel {--per:3;}}
@media (max-width:640px) {.grid.carousel {--per:2; --gap:10px;} .arrow {width:38px; height:38px;} .arrow.prev {left:-4px;} .arrow.next {right:-4px;}}
@media (min-width:1600px) {.grid.carousel {--gap:22px;}}
"""

GRID_JS = """
export default function({data, parentElement, setTriggerValue}) {
  const carousel = data.fill === 'carousel';
  let root = parentElement.querySelector('.grid');
  if (!root) {
    root = document.createElement('div');
    if (carousel) {
      const rail = document.createElement('div');
      rail.className = 'rail';
      rail.appendChild(root);
      parentElement.appendChild(rail);
      const arrow = (cls, label, text, direction) => {
        const el = document.createElement('button');
        el.type = 'button'; el.className = 'arrow ' + cls; el.textContent = text; el.setAttribute('aria-label', label);
        el.onclick = () => root.scrollBy({left: direction * root.clientWidth * 0.9, behavior: 'smooth'});
        rail.appendChild(el);
        return el;
      };
      const prev = arrow('prev', 'Scroll left', '‹', -1);
      const next = arrow('next', 'Scroll right', '›', 1);
      root.arrows = () => {
        prev.hidden = root.scrollLeft < 8;
        next.hidden = root.scrollLeft + root.clientWidth >= root.scrollWidth - 8;
      };
      root.addEventListener('scroll', () => root.arrows(), {passive: true});
    } else {
      parentElement.appendChild(root);
    }
  }
  const kept = root.scrollLeft;
  root.className = 'grid ' + (carousel ? 'carousel ' : '') + (data.people ? 'people' : '') + (data.fill === 'six' ? ' six' : '');
  root.replaceChildren();
  root.dataset.fill = data.fill;
  const add = (parent, tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  const button = (parent, cls, label, type, id) => {
    const el = add(parent, 'button', cls);
    el.type = 'button';
    if (label) el.setAttribute('aria-label', label);
    el.onclick = () => setTriggerValue('action', {type, id});
    return el;
  };
  const image = (parent, src, alt) => { const el = add(parent, 'img'); el.loading = 'lazy'; el.decoding = 'async'; el.src = src; el.alt = alt; };
  for (const item of data.items) {
    if (data.people) {
      const el = button(root, 'person', null, 'actor', item.id);
      el.setAttribute('aria-pressed', item.selected);
      image(el, item.image, '');
      add(el, 'span', 'name', item.name);
      continue;
    }
    const card = add(root, 'article', 'card');
    const open = button(card, 'open', 'Open details for ' + item.title, 'open', item.id);
    image(open, item.image, 'Poster of ' + item.title);
    add(open, 'span', 'name', item.title);
    const meta = add(card, 'div', 'meta', item.meta + ' ');
    if (item.rating) add(meta, 'b', '', 'IMDb ' + Number(item.rating).toFixed(1) + '/10');
    if (item.score) add(meta, 'span', 'leep', ' · LEEP ' + item.score);
    if (item.reason) add(card, 'div', 'reason', item.reason);
    if (item.story) add(card, 'div', 'story', item.story);
    const play = button(card, 'trailer', 'Watch trailer of ' + item.title, 'trailer', item.id);
    play.textContent = '▶ Trailer';
    const heart = button(card, 'heart', (item.liked ? 'Unlike ' : 'Like ') + item.title, 'like', item.id);
    heart.textContent = item.liked ? '♥' : '♡';
    heart.setAttribute('aria-pressed', item.liked);
    if (data.remind) {
      const bell = button(card, 'remind', null, 'remind', item.id);
      bell.textContent = item.reminded ? '✓ Reminder saved' : 'Remind me';
      bell.setAttribute('aria-pressed', item.reminded);
    }
  }
  // Show only complete rows, whatever the screen width.
  const fit = () => {
    if (!root.offsetWidth) return;
    if (root.dataset.fill === 'carousel') { root.arrows(); return; }
    const cards = [...root.children];
    const columns = getComputedStyle(root).gridTemplateColumns.split(' ').length;
    let count = cards.length;
    const full = Math.floor(count / columns) * columns || count;
    if (root.dataset.fill === 'preview') count = Math.min(full, Math.ceil(10 / columns) * columns);
    if (root.dataset.fill === 'rows') count = full;
    cards.forEach((card, i) => { card.hidden = i >= count; });
  };
  root.fit = fit;
  if (!root.watching) {
    root.watching = new ResizeObserver(() => root.fit());
    root.watching.observe(root);
  }
  fit();
  if (carousel) {
    root.scrollTo({left: kept, behavior: 'instant'});
    root.arrows();
  }
}
"""

STORE_JS = """
export default function({data, setStateValue}) {
  const name = data.owner ? 'cinematch-v1:' + data.owner : 'cinematch-v1';
  try {
    if (data.write) localStorage.setItem(name, JSON.stringify(data.write));
    else setStateValue('saved', JSON.parse(localStorage.getItem(name) || '{}'));
  } catch (error) {
    if (!data.write) setStateValue('saved', {unavailable: true});
  }
}
"""

GATE_CSS = """
.lazy {display:flex; gap:16px; overflow:hidden; min-height:330px; padding:4px 0;}
.lazy i {flex:0 0 170px; height:320px; border-radius:10px; background:linear-gradient(100deg,rgba(128,128,128,.14) 30%,rgba(128,128,128,.26) 50%,rgba(128,128,128,.14) 70%);
         background-size:200% 100%; animation:sheen 1.4s linear infinite;}
@keyframes sheen {to {background-position:-200% 0;}}
@media (prefers-reduced-motion:reduce) {.lazy i {animation:none;}}
"""

GATE_JS = """
export default function({parentElement, setTriggerValue}) {
  let box = parentElement.querySelector('.lazy');
  if (box) return;
  box = document.createElement('div');
  box.className = 'lazy';
  box.setAttribute('aria-busy', 'true');
  for (let i = 0; i < 8; i++) box.appendChild(document.createElement('i'));
  parentElement.appendChild(box);
  // Ask for the section a little before it scrolls into view, and only once.
  const watcher = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      watcher.disconnect();
      setTriggerValue('visible', true);
    }
  }, {rootMargin: '500px 0px'});
  watcher.observe(box);
}
"""

_grid = st.components.v2.component("cinematch_grid", css=GRID_CSS, js=GRID_JS)
_gate = st.components.v2.component("leep_gate", css=GATE_CSS, js=GATE_JS)
_store = st.components.v2.component("cinematch_store", js=STORE_JS)


def grid(key, items, on_action, people=False, remind=False, fill="all"):
    def changed():
        action = st.session_state[key].action
        if action:
            on_action(action["type"], action["id"])

    _grid(key=key, data={"items": items, "people": people, "remind": remind, "fill": fill}, on_action_change=changed)


def store(write, on_load, owner=""):
    def loaded():
        on_load(st.session_state["store"].saved)

    _store(key="store", data={"write": write, "owner": owner}, on_saved_change=loaded)


def lazy_gate(key, on_visible):
    """A loading placeholder that tells the app when it is close to the screen."""
    _gate(key=key, data={}, on_visible_change=on_visible)