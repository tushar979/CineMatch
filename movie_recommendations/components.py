"""Two small browser components: the card grid and the local storage keeper."""
import streamlit as st

GRID_CSS = """
.grid {display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:16px;
       font-family:var(--st-font); padding:6px 2px;}
.card {position:relative; display:flex; flex-direction:column; background:#1E1C1A; border:1px solid #33302c;
       border-radius:12px; padding:10px; color:#FAF8F5; transition:transform .2s,border-color .2s;}
.card:hover,.card:focus-within {transform:translateY(-4px); border-color:#D4AF37;}
button {font:inherit; cursor:pointer;}
button:focus-visible {outline:3px solid #FAF8F5; outline-offset:2px;}
.open {background:none; border:0; padding:0; color:inherit; text-align:left;}
img {width:100%; aspect-ratio:2/3; object-fit:cover; border-radius:8px; display:block;}
.name {display:block; font-weight:700; margin-top:8px; line-height:1.3;}
.meta,.story {color:#A8A29E; font-size:13px; margin-top:3px; line-height:1.4;}
.meta b {color:#D4AF37;}
.reason {color:#D4AF37; font-size:12.5px; margin-top:6px;}
.heart {position:absolute; top:16px; right:16px; width:42px; height:42px; border-radius:50%;
        border:1px solid #FAF8F544; background:#121110d9; color:#FAF8F5; font-size:22px; line-height:1;}
.heart:hover {border-color:#E11D48; transform:scale(1.08);}
.heart[aria-pressed=true] {background:#E11D48; border-color:#E11D48;}
.remind {margin-top:auto; min-height:40px; border-radius:20px; background:none; color:#D4AF37; border:1px solid #D4AF37;}
.story {margin-bottom:10px;}
.remind[aria-pressed=true] {background:#D4AF37; color:#121110; font-weight:700;}
.people {grid-template-columns:repeat(auto-fill,minmax(130px,1fr));}
.person {background:#1E1C1A; border:2px solid #33302c; border-radius:14px; padding:14px 8px; color:#FAF8F5;}
.person:hover {border-color:#D4AF37;}
.person[aria-pressed=true] {border-color:#D4AF37; background:#2b2618;}
.person img {width:100px; height:100px; border-radius:50%; margin:0 auto 10px;}
@media (max-width:640px) {
  .grid {grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px;}
  .card {padding:7px;}
}
@media (prefers-reduced-motion:reduce) {.card {transition:none;} .card:hover {transform:none;}}
"""

GRID_JS = """
export default function({data, parentElement, setTriggerValue}) {
  let root = parentElement.querySelector('.grid');
  if (!root) { root = document.createElement('div'); parentElement.appendChild(root); }
  root.className = 'grid ' + (data.people ? 'people' : '');
  root.replaceChildren();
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
  const image = (parent, src, alt) => { const el = add(parent, 'img'); el.src = src; el.alt = alt; };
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
    if (item.rating) add(meta, 'b', '', '★ ' + item.rating);
    if (item.reason) add(card, 'div', 'reason', item.reason);
    if (item.story) add(card, 'div', 'story', item.story);
    const heart = button(card, 'heart', (item.liked ? 'Unlike ' : 'Like ') + item.title, 'like', item.id);
    heart.textContent = item.liked ? '♥' : '♡';
    heart.setAttribute('aria-pressed', item.liked);
    if (data.remind) {
      const bell = button(card, 'remind', null, 'remind', item.id);
      bell.textContent = item.reminded ? '✓ Reminder saved' : 'Remind me';
      bell.setAttribute('aria-pressed', item.reminded);
    }
  }
}
"""

STORE_JS = """
export default function({data, setStateValue}) {
  const name = 'cinematch-v1';
  try {
    if (data.write) localStorage.setItem(name, JSON.stringify(data.write));
    else setStateValue('saved', JSON.parse(localStorage.getItem(name) || '{}'));
  } catch (error) {
    if (!data.write) setStateValue('saved', {unavailable: true});
  }
}
"""

_grid = st.components.v2.component("cinematch_grid", css=GRID_CSS, js=GRID_JS)
_store = st.components.v2.component("cinematch_store", js=STORE_JS)


def grid(key, items, on_action, people=False, remind=False):
    def changed():
        action = st.session_state[key].action
        if action:
            on_action(action["type"], action["id"])

    _grid(key=key, data={"items": items, "people": people, "remind": remind}, on_action_change=changed)


def store(write, on_load):
    def loaded():
        on_load(st.session_state["store"].saved)

    _store(key="store", data={"write": write}, on_saved_change=loaded)
