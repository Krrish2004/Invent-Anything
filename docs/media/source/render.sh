#!/usr/bin/env bash
# Requires Sculta, librsvg, Inter and DejaVu Sans Mono.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -- "$work"/*; rmdir "$work"' EXIT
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
    <text x="170" y="154">IA  /  SOURCE EDITION</text>
    <text x="90" y="470">CODEX  +  CLAUDE CODE</text>
  </g>
  <g font-family="Inter" fill="#10283f">
    <text x="82" y="300" font-weight="bold" font-size="116" letter-spacing="-6">Invent Anything</text>
    <text x="90" y="376" font-size="39" letter-spacing="-1">From a goal, paper or SRS to working software</text>
  </g>
</svg>
SVG
rsvg-convert "$work/hero.svg" -o ../hero.png
for scene in layers lens drive product catalog specialist batch pair; do
  sculta eval --strict --scene --view iso --size 1050 --render "$work/$scene.png" "$scene.sculta"
done

# Crop the viewport label and keep the full geometry. Place labels separately
# so they stay sharp at both README and documentation-site widths.
scene_image() {
  local scene=$1 x=$2 y=$3 size=$4
  local data
  data=$(base64 < "$work/$scene.png" | tr -d '\n')
  printf '<svg x="%s" y="%s" width="%s" height="%s" viewBox="0 46 1050 1004" preserveAspectRatio="xMidYMin slice" overflow="hidden"><image width="1050" height="1050" xlink:href="data:image/png;base64,%s"/></svg>\n' "$x" "$y" "$size" "$size" "$data"
}
cat > "$work/workflow.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1680" height="540" font-family="Inter" fill="#112b43">
<rect width="100%" height="100%" fill="#f6f8fc"/>
<path stroke="#c8d4e0" stroke-width="2" d="M420 45v450 M840 45v450 M1260 45v450"/>
$(scene_image layers 60 70 300)
$(scene_image lens 480 70 300)
$(scene_image drive 900 70 300)
$(scene_image product 1320 70 300)
<g font-family="DejaVu Sans Mono" font-size="23" fill="#12666a" letter-spacing="2">
<text x="44" y="58">01 / IA</text><text x="464" y="58">02 / REA</text>
<text x="884" y="58">03 / TOOL CREATOR</text><text x="1304" y="58">04 / HOST + IA</text>
</g>
<g font-size="37" font-weight="bold" letter-spacing="-1">
<text x="44" y="422">Design</text><text x="464" y="422">Research</text>
<text x="884" y="422">Equip</text><text x="1304" y="422">Deliver</text>
</g>
<g font-size="25" fill="#344e66">
<text x="44" y="467">Map the requirements</text><text x="44" y="499">to modules and tests.</text>
<text x="464" y="467">Study each mechanism.</text><text x="464" y="499">Split unresolved parts.</text>
<text x="884" y="467">Reuse existing tools.</text><text x="884" y="499">Build what’s missing.</text>
<text x="1304" y="467">Build and test against</text><text x="1304" y="499">the original request.</text>
</g>
</svg>
SVG
cat > "$work/discovery.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1600" height="555" font-family="Inter" fill="#112b43">
<rect width="100%" height="100%" fill="#f6f8fc"/>
$(scene_image catalog 28 14 510)
<text x="580" y="85" font-family="DejaVu Sans Mono" font-size="23" fill="#12666a" letter-spacing="2">IA MCP  /  GUIDANCE LOOKUP</text>
<text x="578" y="164" font-size="53" font-weight="bold" letter-spacing="-2">Load tools on demand</text>
<g font-size="29" font-weight="bold">
<text x="580" y="250">Full catalog</text><text x="1514" y="250" text-anchor="end">311,077</text>
<text x="580" y="355">Progressive discovery</text><text x="1514" y="355" text-anchor="end">72,582</text>
</g>
<rect x="580" y="271" width="934" height="27" fill="#315169"/>
<rect x="580" y="376" width="934" height="27" fill="#dce5ef"/>
<rect x="580" y="376" width="218" height="27" fill="#008889"/>
<g font-size="24" fill="#344e66">
<text x="580" y="468">Estimated context tokens for the same search and section read.</text>
<text x="580" y="505">Median of five fresh sessions per profile. No model calls.</text>
</g>
</svg>
SVG
for figure in workflow discovery; do
  rsvg-convert "$work/$figure.svg" -o "../$figure.png"
done

cat > "$work/specialists.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1600" height="540" font-family="Inter" fill="#112b43">
<rect width="100%" height="100%" fill="#f6f8fc"/>
$(scene_image specialist 32 9 520)
<text x="600" y="80" fill="#12666a" font-family="DejaVu Sans Mono" font-size="24" letter-spacing="3">IA  /  LOCAL SPECIALISTS</text>
<text x="597" y="165" font-size="55" font-weight="bold" letter-spacing="-2">One model, one adapter per tool</text>
<path stroke="#c8d4e0" stroke-width="2" d="M600 210h910"/>
<rect x="600" y="260" width="19" height="19" fill="#f16b20"/>
<rect x="600" y="385" width="19" height="19" fill="#13606c"/>
<g font-size="34" font-weight="bold">
<text x="647" y="282">Active LoRA adapter</text>
<text x="647" y="407">Shared Qwen3.5-4B base</text>
</g>
<g fill="#344e66" font-size="29">
<text x="647" y="332">IA loads the adapter for the selected tool.</text>
<text x="647" y="457">Training leaves the foundation weights frozen.</text>
</g>
</svg>
SVG
cat > "$work/training.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1600" height="510" font-family="Inter" fill="#112b43">
<rect width="100%" height="100%" fill="#f6f8fc"/>
$(scene_image batch 32 5 500)
<text x="580" y="76" fill="#12666a" font-family="DejaVu Sans Mono" font-size="24" letter-spacing="3">TRAINING  /  DEFAULT THRESHOLD</text>
<text x="578" y="156" font-size="52" font-weight="bold" letter-spacing="-2">When does the tool take over?</text>
<g font-size="30" fill="#344e66">
<text x="580" y="222">Each batch needs 10 new eligible demonstrations.</text>
<text x="580" y="272">Only installed updates count toward the threshold.</text>
</g>
<path stroke="#008688" stroke-width="40" stroke-dasharray="82 11" d="M580 344h837"/>
<path stroke="#ef7228" stroke-width="40" d="M1417 344h82"/>
<g font-size="27" font-weight="bold">
<text x="580" y="421">90 trained · frontier leads</text>
<text x="1500" y="421" text-anchor="end">100 trained · local tool leads</text>
</g></svg>
SVG
for figure in specialists training; do
  rsvg-convert "$work/$figure.svg" -o "../$figure.png"
done

cat > "$work/installation.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1600" height="510" font-family="Inter" fill="#112b43">
<linearGradient id="paper" x2="0" y2="1"><stop stop-color="#f6f8fc"/><stop offset="1" stop-color="#eaedf4"/></linearGradient>
<rect width="100%" height="100%" fill="url(#paper)"/>
$(scene_image pair 32 -8 548)
<text x="623" y="86" font-family="DejaVu Sans Mono" font-size="24" fill="#12666a" letter-spacing="3">SOURCE INSTALL  /  IA + REA</text>
<text x="619" y="166" font-size="53" font-weight="bold" letter-spacing="-2">One command builds both tools</text>
<path stroke="#c2cfdc" stroke-width="2" d="M623 208h895"/>
<g font-size="30">
<circle cx="635" cy="266" r="11" fill="#008889"/>
<text x="670" y="277" font-weight="bold">REA</text><text x="785" y="277">Studies reference software and exports evidence.</text>
<circle cx="635" cy="336" r="11" fill="#ef7228"/>
<text x="670" y="347" font-weight="bold">IA</text><text x="785" y="347">Tracks design decisions, builds and checks.</text>
</g>
<text x="623" y="438" font-size="28" fill="#344e66">Both MCP servers connect to Codex and Claude Code.</text>
</svg>
SVG
rsvg-convert "$work/installation.svg" -o ../installation.png
