"""Login through Auth0 (email and password, or Google), using Streamlit's built-in st.login()."""
import hashlib
from html import escape
from urllib.parse import urlsplit

import requests
import streamlit as st

from brand import BRAND, logo

# The login library waits only 5 seconds for Auth0, which fails on a slow connection.
# Give it 30 seconds. Done once; harmless if the module is missing.
for _module_name in ("httpx", "httpx2"):  # the library is called httpx2 in newer versions
    try:
        _module = __import__(_module_name)
        if not getattr(_module.AsyncClient, "_leep_patient", False):
            def _make(original, module):
                def _patient_init(self, *args, **kwargs):
                    kwargs["timeout"] = module.Timeout(30.0)  # replaces the library's own 5 seconds
                    original(self, *args, **kwargs)
                return _patient_init

            _module.AsyncClient.__init__ = _make(_module.AsyncClient.__init__, _module)
            _module.AsyncClient._leep_patient = True
    except (ImportError, AttributeError):
        pass

# Auth0's standard name for its email and password user list.
PASSWORD_DATABASE = "Username-Password-Authentication"


def login_ready():
    """True once the [auth] settings have been added to the secrets."""
    try:
        auth = st.secrets["auth"]
        return all(auth[name] for name in ("client_id", "client_secret", "cookie_secret",
                                           "redirect_uri", "server_metadata_url"))
    except Exception:
        return False


def require_login(mode, switch_mode):
    """Stop the page here unless a verified user is logged in. Returns that user's private ID."""
    signed_in = login_ready() and getattr(st.user, "is_logged_in", False)
    if signed_in and st.user.get("email_verified") is not False:
        return hashlib.sha256(str(st.user.get("sub")).encode()).hexdigest()[:16]

    # Visitors who are not logged in go straight to the login page, with no button to press.
    if login_ready() and not signed_in:
        st.login()
        st.stop()

    _, middle, _ = st.columns([1, 2, 1])
    with middle:
        st.button("☀️ Light" if mode == "dark" else "🌙 Dark", key="mode", on_click=switch_mode)
        st.markdown(f'<div class="hero">{logo(mode, 110)}<div class="title">Welcome to <span>{BRAND}</span></div>'
                    '<div class="sub">Log in or create an account to start exploring films.</div></div>',
                    unsafe_allow_html=True)
        if not login_ready():
            st.error("Login is not set up yet. Add the [auth] settings to your secrets.")
        elif signed_in:
            email = escape(str(st.user.get("email", "your email")))
            st.info(f"We sent a verification link to **{email}**. Open it, then log in again.")
            st.button("Log out", key="logout_unverified", on_click=st.logout, type="primary", width="stretch")
    st.stop()


def send_password_email():
    auth = st.secrets["auth"]
    domain = urlsplit(auth["server_metadata_url"]).netloc
    try:
        requests.post(f"https://{domain}/dbconnections/change_password", timeout=(5, 10),
                      json={"client_id": auth["client_id"], "email": st.user.get("email"),
                            "connection": PASSWORD_DATABASE}).raise_for_status()
        st.toast("Check your email for a link to change your password.")
    except requests.RequestException:
        st.toast("The email could not be sent. Please try again.")


def account_box(place=""):
    """Who is logged in, with log out (and change password for email accounts)."""
    st.caption(f"Signed in as **{st.user.get('name') or st.user.get('email')}**")
    if st.session_state.get("role") == "admin":
        st.caption("🛡️ Administrator")
    if str(st.user.get("sub", "")).startswith("auth0|"):
        st.button("Change password", key=f"password{place}", on_click=send_password_email, width="stretch")
    st.button("Log out", key=f"logout{place}", on_click=st.logout, width="stretch")