#!/usr/bin/env bash
# Rebuild the four public figures with IA's pinned Sculta engine and librsvg.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
for scene in core layers lens drive build product catalog pair; do
  node ../../../scripts/ia.mjs sculta eval --strict --scene --view iso --size 1440 \
    --render "$work/$scene.png" "$scene.sculta" > "$work/$scene.txt"
  head -1 "$work/$scene.txt"
done

# The isometric viewport puts its orientation label in the top left margin.
# Crop only that margin. All solids and their shadows come from Sculta.
model() {
  local scene=$1 x=$2 y=$3 size=$4
  printf '<svg x="%s" y="%s" width="%s" height="%s" viewBox="0 60 1440 1380" overflow="hidden"><image width="1440" height="1440" xlink:href="data:image/png;base64,' "$x" "$y" "$size" "$size"
  base64 < "$work/$scene.png" | tr -d '\n'
  printf '"/></svg>\n'
}
paper() {
  cat <<SVG
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="$1" height="$2" font-family="Inter" fill="#10293e">
<defs>
<linearGradient id="wash" x2="0" y2="1"><stop stop-color="#f5f7fb"/><stop offset="1" stop-color="#eaedf4"/></linearGradient>
<pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" stroke="#31516a" opacity=".28" fill="none"/></pattern>
<style>.mono{font-family:DejaVu Sans Mono;font-size:23px;letter-spacing:2px}.title{font-size:52px;font-weight:700;letter-spacing:-2px}.body{font-size:30px;fill:#355167}</style>
</defs>
<rect width="100%" height="100%" fill="url(#wash)"/>
SVG
}
finish() {
  rsvg-convert "$work/$1.svg" -o "../$1.png"
}
cat > "$work/hero.svg" <<SVG
$(paper 1680 520)
<path fill="#10293e" d="M0 0H1130L970 520H0Z"/>
<path fill="url(#grid)" d="M0 0H1130L970 520H0Z"/>
<g transform="translate(75,84)">
<path fill="#ff823f" d="M0 31L16 0h13L13 31zm23 0L39 0h13L36 31z"/>
<text class="mono" fill="#a4e5de" x="74" y="25">IA  /  SOFTWARE ENGINEERING</text>
<text x="-6" y="178" font-size="119" letter-spacing="-6" font-weight="bold" fill="white">Invent Anything</text>
<text y="256" font-size="39" fill="#e2ecf4" letter-spacing="-1">Design, research and test software</text>
<text y="307" font-size="39" fill="#e2ecf4" letter-spacing="-1">with your coding agent.</text>
</g>
$(model core 1126 0 515)
<path d="M1170 47h32m-16 -16v32 M1546 47h32m-16 -16v32 M1170 467h32m-16 -16v32 M1546 467h32m-16 -16v32" stroke="#8ca1b1" stroke-width="2"/>
</svg>
SVG
finish hero

stage() {
  local center=$1
  cat <<SVG
$(model "$2" "$((center-134))" 119 268)
<g text-anchor="middle">
<text x="$center" y="448" font-size="36" font-weight="bold" letter-spacing="-1">$3</text>
<text x="$center" y="497" font-size="27" fill="#334e63">$4</text>
<text x="$center" y="533" font-size="27" fill="#334e63">$5</text>
</g>
SVG
}
cat > "$work/workflow.svg" <<SVG
$(paper 1800 680)
<rect width="1800" height="100" fill="#10293e"/>
<text x="56" y="66" font-size="43" letter-spacing="-1" font-weight="bold" fill="white">The IA workflow</text>
<text x="1744" y="61" text-anchor="end" class="mono" fill="#a4e5de">GOAL  /  PAPER  /  REQUIREMENTS</text>
<rect y="119" width="1800" height="268" fill="url(#wash)"/>
$(stage 180 layers 'Design' 'Map requirements' 'to modules and tests.')
$(stage 540 lens 'Research' 'Use REA to study' 'each mechanism.')
$(stage 900 drive 'Prepare tools' 'Reuse tools or build' 'the missing ones.')
$(stage 1260 build 'Integrate' 'Build each part and' 'connect its interfaces.')
$(stage 1620 product 'Verify' 'Test the product' 'against the request.')
<g fill="none" stroke="#117b80" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
<path id="arrow" d="M330 255h60m-17 -16l17 16 -17 16"/>
<use xlink:href="#arrow" x="360"/><use xlink:href="#arrow" x="720"/><use xlink:href="#arrow" x="1080"/>
<path stroke="#ce571e" d="M1620 569v32q0 17 -17 17H1302 M498 618H197q-17 0 -17 -17v-32m-14 16l14 -16 14 16"/>
</g>
<text x="900" y="628" text-anchor="middle" font-size="29" font-weight="600" fill="#9d421b">If a check fails, revisit the affected design and retest.</text>
</svg>
SVG
finish workflow

cat > "$work/installation.svg" <<SVG
$(paper 1600 530)
$(model pair 20 0 530)
<text x="615" y="78" class="mono" fill="#12666a">LOCAL INSTALLATION</text>
<text x="612" y="157" class="title">One CLI, three MCP sessions</text>
<g stroke="#bfced9" stroke-width="2"><path d="M615 202h924 M615 292h924 M615 382h924"/></g>
<g font-family="DejaVu Sans Mono" font-size="30" font-weight="bold" fill="#0b6365">
<text x="615" y="260">ia mcp</text>
<text x="615" y="350">ia research mcp</text>
<text x="615" y="440">ia sculta mcp</text>
</g>
<g class="body">
<text x="967" y="260">Plan, build and verify software.</text>
<text x="967" y="350">Inspect references and export evidence.</text>
<text x="967" y="440">Model, check and export geometry.</text>
</g>
</svg>
SVG
finish installation

cat > "$work/discovery.svg" <<SVG
$(paper 1600 540)
$(model catalog 10 0 540)
<text x="604" y="73" class="mono" fill="#12666a">MCP DISCOVERY</text>
<text x="601" y="150" class="title">Tools visible at startup</text>
<g font-size="27" fill="#3e596d"><text x="604" y="221">Server</text><text x="1110" y="221" text-anchor="end">Full catalog</text><text x="1510" y="221" text-anchor="end">On demand</text></g>
<path d="M604 242h906 M604 333h906 M604 424h906" stroke="#bfced9" stroke-width="2"/>
<g font-size="34" font-weight="bold">
<text x="604" y="301">IA</text><text x="604" y="392">REA</text>
<g text-anchor="end"><text x="1110" y="301">47</text><text x="1110" y="392">303</text>
<g fill="#067175"><text x="1510" y="301">6</text><text x="1510" y="392">5</text></g></g>
</g>
<text x="604" y="486" font-size="26" fill="#345067">Call discover_tools, then refresh the catalog to use the tools.</text>
</svg>
SVG
finish discovery
