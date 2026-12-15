# Film scan overlays (strong film, `?film=strong`)

Two short loops in `public/video/`, laid over the page by `public/js/ink.js` (`strongFilmLayer`).

| File | Source | Author | Use |
|---|---|---|---|
| `film-dark.webm` | https://pixabay.com/videos/dust-and-scratches-dust-texture-257443/ | ElazaParvin | dark dust and hairs, `mix-blend-mode: multiply` |
| `film-light.webm` | https://pixabay.com/videos/film-dust-scratches-distressed-old-245078/ | Gooseflats | light specks and scratches, `mix-blend-mode: screen` |

Licence: Pixabay Content License (free for commercial use, no attribution required; the clips
must not be offered for download on their own). Here they are one layer of the page design.

Processing (ffmpeg): first 8 s, cropped inside the film gate (dark clip), greyscale, 12 fps,
960x540, VP9 at CRF 40. The dark clip's near-white is pushed to pure white so multiply leaves
the paper untouched.
