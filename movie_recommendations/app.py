# The website may be set to start from app.py, so this simply runs ui.py.
import runpy
from pathlib import Path

runpy.run_path(str(Path(__file__).with_name("ui.py")), run_name="__main__")