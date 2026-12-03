# dmgbuild settings for the Molly DMG. Run by script/molly-release.sh:
#   dmgbuild -s dmg-settings.py -D app=<Molly.app> -D background=<background.tiff> -D icon=<icon.icns> "Molly" <out.dmg>
# dmgbuild writes the Finder layout (.DS_Store) itself, so this works on a runner without a Finder session.
import os

app = defines["app"]  # noqa: F821 (dmgbuild provides `defines`)
app_name = os.path.basename(app)

format = "UDZO"
filesystem = "HFS+"

files = [app]
symlinks = {"Applications": "/Applications"}

badge_icon = None
icon = defines["icon"]  # noqa: F821
background = defines["background"]  # noqa: F821

# Keep these numbers in step with script/molly-release/make-background.ts: the window is the background's size in
# points, and the arrow between the two icons is drawn at y = 190 from x = 252 to x = 408.
window_rect = ((200, 200), (660, 400))
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False

icon_size = 112
text_size = 13
icon_locations = {app_name: (180, 190), "Applications": (480, 190)}
