#!/usr/bin/env bash
# Requires Sculta, librsvg, Inter and DejaVu Sans Mono.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -f "$work/core.png" "$work/hero.svg"; rmdir "$work"' EXIT
sculta eval --strict --scene --view iso --size 1200 --render "$work/core.png" core.sculta
cat > "$work/hero.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1700" height="600">
  <linearGradient id="paper" x2="0" y2="1">
    <stop stop-color="#f6f8fc"/><stop offset="1" stop-color="#eaedf4"/>
  </linearGradient>
  <rect width="1700" height="600" fill="url(#paper)"/>
  <clipPath id="crop"><rect x="1090" width="520" height="600"/></clipPath>
  <image clip-path="url(#crop)" x="1050" width="600" height="600" xlink:href="data:image/png;base64,$(base64 < "$work/core.png" | tr -d '\n')"/>
  <path stroke="#8da2b6" stroke-width="2" d="M1040 52h24m-12 -12v24 M1040 548h24m-12 -12v24 M1636 52h24m-12 -12v24 M1636 548h24m-12 -12v24"/>
  <g font-family="DejaVu Sans Mono" font-size="24" letter-spacing="3" fill="#334c65">
    <path fill="#f16b20" d="M89 165l20 -40h13l-20 40zm22 0 20 -40h13l-20 40z"/>
    <text x="170" y="154">IA  /  ENGINEERING WORKFLOW</text>
    <text x="90" y="470">CODEX  +  CLAUDE CODE</text>
  </g>
  <g font-family="Inter" fill="#10283f">
    <text x="82" y="300" font-weight="bold" font-size="116" letter-spacing="-6">Invent Anything</text>
    <text x="90" y="376" font-size="42" letter-spacing="-1">From a specification to a tested product</text>
  </g>
</svg>
SVG
rsvg-convert "$work/hero.svg" -o ../hero.png
