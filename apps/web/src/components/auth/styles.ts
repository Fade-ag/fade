/**
 * CSS for the sign-in sheet (keyframes, masked ring, grain) and the skin that pulls
 * Privy's remaining screens (wallet picker, LINK X, wallet confirms) onto the FADE look.
 * Rendered as hoisted <style> tags by <LoginSheet />. Global reduced-motion rules in
 * globals.css already freeze every keyframe animation here.
 */

const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.9 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";

export const AUTH_CSS = `
@keyframes fa-spin { to { transform: rotate(360deg); } }
@keyframes fa-sheen {
  0% { transform: translateX(-120%) skewX(-20deg); }
  42%, 100% { transform: translateX(340%) skewX(-20deg); }
}
@keyframes fa-blink { 0%, 48% { opacity: 1; } 52%, 100% { opacity: 0; } }
@keyframes fa-scan { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@keyframes fa-dot { 0%, 70%, 100% { opacity: 0.25; transform: scale(0.8); } 35% { opacity: 1; transform: scale(1); } }

.fa-ring {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1px;
  overflow: hidden;
  pointer-events: none;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
}
.fa-ring > i {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 1600px;
  height: 1600px;
  margin: -800px 0 0 -800px;
  background: conic-gradient(
    from 0deg,
    rgb(184 255 44 / 0.95) 0deg,
    rgb(184 255 44 / 0.12) 70deg,
    rgb(255 255 255 / 0.06) 120deg,
    rgb(255 46 91 / 0.12) 150deg,
    rgb(255 46 91 / 0.95) 205deg,
    rgb(255 46 91 / 0.12) 260deg,
    rgb(255 255 255 / 0.06) 300deg,
    rgb(184 255 44 / 0.12) 330deg,
    rgb(184 255 44 / 0.95) 360deg
  );
  animation: fa-spin 18s linear infinite;
}
.fa-ring.fa-ring-fast > i { animation-duration: 1.4s; }

.fa-grain::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  opacity: 0.075;
  mix-blend-mode: overlay;
  background-image: ${NOISE};
}

.fa-sheen { transform-box: fill-box; animation: fa-sheen 5.5s cubic-bezier(0.45, 0, 0.2, 1) 0.5s infinite; }
.fa-caret { animation: fa-blink 1.05s steps(1) infinite; }
.fa-scan { animation: fa-scan 0.9s cubic-bezier(0.45, 0, 0.55, 1) infinite; }
.fa-dot { animation: fa-dot 1.1s ease-in-out infinite; }
.fa-code-input::selection { background: transparent; }
`;

/**
 * Privy modal skin. Its palette lives on :root; declaring on #privy-dialog wins for
 * everything inside it. Fonts, radii and the frame are pulled onto the FADE look.
 */
export const PRIVY_SKIN_CSS = `
#privy-dialog {
  --privy-color-background: #0b0d10;
  --privy-color-background-2: #111419;
  --privy-color-border-default: rgb(255 255 255 / 0.1);
  --privy-color-accent: #b8ff2c;
  --privy-color-error: #ff2e5b;
  --privy-color-success: #b8ff2c;
  --privy-border-radius-sm: 10px;
  --privy-border-radius-md: 14px;
  --privy-border-radius-mdlg: 18px;
  --privy-border-radius-lg: 26px;
  font-family: var(--font-grotesk), ui-sans-serif, system-ui, sans-serif;
}
#privy-dialog :is(div, p, span, button, input, label, a, li, h1, h2, h3, h4, h5, h6) {
  font-family: var(--font-grotesk), ui-sans-serif, system-ui, sans-serif;
}
#privy-dialog-backdrop {
  background: rgb(7 8 10 / 0.72) !important;
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
}
#privy-dialog h3 {
  font-family: var(--font-archivo), var(--font-grotesk), sans-serif !important;
  font-weight: 900 !important;
  font-variation-settings: "wdth" 125;
  text-transform: uppercase;
  letter-spacing: -0.005em;
  font-size: 19px;
  color: #f3f4f6;
}
`;
