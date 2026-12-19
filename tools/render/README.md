# Pictures

The drone, body and header pictures on the Frontiers pages are rendered with
Blender, using the render toolkit from Ex Machinis (`exm_render/` and
`render.py`, copied from `tools/render/` in the Ex Machinis repository; MIT
licence, copyright David Rozak and the Ex Machinis contributors: see `LICENSE`). `frontiers.py` picks what to render for Frontiers and
writes WebP files to `src/ui/img/`, which `npm run build` copies to the site.
The pictures are committed, so building the site needs no Blender.

## Set up

Blender's Python module needs Python 3.13:

```bash
uv venv -p 3.13 tools/render/.venv
```

```bash
uv pip install -p tools/render/.venv -r tools/render/requirements.txt
```

## Render

```bash
tools/render/.venv/bin/python tools/render/frontiers.py
```

That renders everything (about 5 minutes on a laptop's CPU). Name a set to
render only it (`drones`, `bodies` or `headers`), and add `--draft` for a quick,
noisy check of a layout.

- **Drones:** one portrait per kind of drone the samples use, plus a station
  and a plain hull for any other kind (`DRONES` and `EXTRA` in `frontiers.py`).
  `src/ui/pictures.ts` picks a drone's picture from the part of its identity
  before the `:`.
- **Bodies:** three of each kind of body; a body always shows the same one
  (its id modulo 3).
- **Headers:** wide scenes behind the page's title bar and the workshop's.

`render.py` still renders anything the Ex Machinis toolkit can, for example
`tools/render/.venv/bin/python tools/render/render.py drone --list`.
