export const DEFAULT_BUSINESS_MAP_LOGO =
  'https://images.unsplash.com/photo-1557426272-fc91fdb8f385?w=200&auto=format&fit=crop';

export const BUSINESS_MAP_PIN_STYLE_ID = 'hanar-business-map-pin-styles';

export const BUSINESS_MAP_PIN_CSS = `
@keyframes hanar-pin-drop {
  0% {
    opacity: 0;
    transform: translate(-50%, -160%) scale(0.45);
  }
  65% {
    opacity: 1;
    transform: translate(-50%, -92%) scale(1.08);
  }
  100% {
    opacity: 1;
    transform: translate(-50%, -100%) scale(1);
  }
}

@keyframes hanar-pin-pulse {
  0%, 100% {
    box-shadow:
      0 0 0 3px #ffffff,
      0 0 0 6px rgba(219, 39, 119, 0.35),
      0 18px 40px rgba(15, 23, 42, 0.24);
  }
  50% {
    box-shadow:
      0 0 0 3px #ffffff,
      0 0 0 10px rgba(219, 39, 119, 0),
      0 22px 46px rgba(190, 24, 93, 0.22);
  }
}

@keyframes hanar-pin-pulse-premium {
  0%, 100% {
    box-shadow:
      0 0 0 3px #ffffff,
      0 0 0 6px rgba(234, 179, 8, 0.55),
      0 18px 42px rgba(161, 98, 7, 0.28);
  }
  50% {
    box-shadow:
      0 0 0 3px #ffffff,
      0 0 0 11px rgba(234, 179, 8, 0),
      0 22px 48px rgba(161, 98, 7, 0.32);
  }
}

@keyframes hanar-orbit-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes hanar-orbit-spin-reverse {
  from { transform: rotate(360deg); }
  to { transform: rotate(0deg); }
}

@keyframes hanar-sonar-ping {
  0% {
    opacity: 0.72;
    transform: scale(0.55);
  }
  100% {
    opacity: 0;
    transform: scale(1.24);
  }
}

@keyframes hanar-avatar-breathe {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.03); }
}

@keyframes hanar-label-rise {
  0% {
    opacity: 0;
    transform: translateY(-4px) scale(0.92);
  }
  100% {
    opacity: 1;
    transform: translateY(-18px) scale(1);
  }
}

.hanar-business-map-pin {
  position: absolute;
  transform: translate(-50%, -100%);
  cursor: pointer;
  z-index: 10;
  animation: hanar-pin-drop 0.6s cubic-bezier(0.34, 1.45, 0.64, 1) both;
  will-change: transform, opacity;
}

.hanar-business-map-pin--instant {
  animation: none;
  opacity: 1;
  transform: translate(-50%, -100%);
}

@keyframes hanar-pin-pop-selected {
  0% {
    transform: translate(-50%, -100%) scale(0.85);
  }
  55% {
    transform: translate(-50%, -100%) scale(1.12);
  }
  100% {
    transform: translate(-50%, -100%) scale(1);
  }
}

.hanar-business-map-pin--selected {
  z-index: 9999;
  isolation: isolate;
  animation: hanar-pin-pop-selected 0.38s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.hanar-business-map-pin--instant.hanar-business-map-pin--selected {
  animation: hanar-pin-pop-selected 0.38s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.hanar-business-map-pin__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: 120px;
}

.hanar-business-map-pin--selected .hanar-business-map-pin__card {
  max-width: 240px;
  gap: 8px;
}

.hanar-business-map-pin__label-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  pointer-events: none;
}

.hanar-business-map-pin__name {
  margin: 0;
  padding: 2px 8px;
  max-width: 116px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid rgba(15, 23, 42, 0.12);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.14);
  font: 600 11px/1.25 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  color: #0f172a;
  pointer-events: none;
}

.hanar-business-map-pin__meta {
  display: none;
  margin: 0;
  padding: 2px 9px;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.97);
  border: 1px solid rgba(15, 23, 42, 0.12);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.16);
  font: 600 10.5px/1.3 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  color: #475569;
  pointer-events: none;
}

.hanar-business-map-pin--selected .hanar-business-map-pin__label-box {
  position: relative;
  z-index: 4;
  transform: translateY(-18px);
  animation: hanar-label-rise 0.36s cubic-bezier(0.22, 1, 0.36, 1) 0.05s both;
}

.hanar-business-map-pin--selected .hanar-business-map-pin__name {
  max-width: 220px;
  padding: 5px 14px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.01em;
  background: rgba(15, 23, 42, 0.88);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow:
    0 10px 26px rgba(15, 23, 42, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.hanar-business-map-pin--selected .hanar-business-map-pin__meta {
  display: block;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-color: rgba(15, 23, 42, 0.08);
  box-shadow: 0 6px 16px rgba(15, 23, 42, 0.12);
}

.hanar-business-map-pin__logo-wrap {
  width: 40px;
  height: 40px;
  border-radius: 999px;
  overflow: hidden;
  border: 3px solid #fff;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.22);
  background: #f1f5f9;
  transition: width 0.28s cubic-bezier(0.34, 1.56, 0.64, 1),
    height 0.28s cubic-bezier(0.34, 1.56, 0.64, 1),
    transform 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.25s ease;
}

.hanar-business-map-pin:hover .hanar-business-map-pin__logo-wrap {
  transform: translateY(-2px) scale(1.06);
}

.hanar-business-map-pin--selected .hanar-business-map-pin__logo-wrap {
  width: 104px;
  height: 104px;
  padding: 3px;
  border: none;
  background: linear-gradient(135deg, #db2777 0%, #8b5cf6 50%, #0d9488 100%);
  box-shadow:
    0 0 0 3px #ffffff,
    0 0 0 6px rgba(219, 39, 119, 0.28),
    0 18px 42px rgba(15, 23, 42, 0.26);
  animation:
    hanar-pin-pulse 2.2s ease-in-out 0.3s infinite,
    hanar-avatar-breathe 3.6s ease-in-out 0.4s infinite;
}

.hanar-business-map-pin--selected .hanar-business-map-pin__logo-wrap img {
  border-radius: 999px;
}

.hanar-business-map-pin--premium {
  z-index: 20;
}

.hanar-business-map-pin--premium.hanar-business-map-pin--selected {
  z-index: 9999;
}

.hanar-business-map-pin--premium:not(.hanar-business-map-pin--selected) .hanar-business-map-pin__logo-wrap {
  border: 3px solid #e8c547;
  box-shadow:
    0 0 0 1.5px rgba(255, 255, 255, 0.95),
    0 4px 14px rgba(15, 23, 42, 0.22),
    0 0 10px rgba(212, 160, 23, 0.35);
}

.hanar-business-map-pin--premium.hanar-business-map-pin--selected .hanar-business-map-pin__logo-wrap {
  background: linear-gradient(135deg, #f59e0b 0%, #fde047 50%, #d97706 100%);
  box-shadow:
    0 0 0 3px #ffffff,
    0 0 0 6px rgba(234, 179, 8, 0.42),
    0 18px 42px rgba(161, 98, 7, 0.28);
  animation:
    hanar-pin-pulse-premium 2.2s ease-in-out 0.3s infinite,
    hanar-avatar-breathe 3.6s ease-in-out 0.4s infinite;
}

.hanar-business-map-pin__logo-wrap img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.35;
  transition: opacity 0.2s ease;
}

.hanar-business-map-pin__logo-wrap img.hanar-business-map-pin__logo--ready {
  opacity: 1;
}

.hanar-business-map-pin__tail {
  display: block;
  width: 0;
  height: 0;
  margin-top: -2px;
  border-left: 7px solid transparent;
  border-right: 7px solid transparent;
  border-top: 10px solid #fff;
  filter: drop-shadow(0 2px 2px rgba(15, 23, 42, 0.18));
}

.hanar-business-map-pin--selected .hanar-business-map-pin__tail {
  border-top-color: #be185d;
  filter: drop-shadow(0 3px 5px rgba(190, 24, 93, 0.32));
}

.hanar-business-map-pin--premium.hanar-business-map-pin--selected .hanar-business-map-pin__tail {
  border-top-color: #d97706;
  filter: drop-shadow(0 3px 5px rgba(217, 119, 6, 0.35));
}

@keyframes hanar-radial-ring-in {
  0% {
    opacity: 0;
    transform: translate(-50%, 50%) scale(0.38) rotate(-18deg);
  }
  70% {
    opacity: 1;
    transform: translate(-50%, 50%) scale(1.03) rotate(2deg);
  }
  100% {
    opacity: 1;
    transform: translate(-50%, 50%) scale(1) rotate(0deg);
  }
}

@keyframes hanar-radial-btn-in {
  0% {
    opacity: 0;
    transform: translate(calc(-50% + var(--from-x, 0px)), calc(-50% + var(--from-y, 0px))) scale(0.25);
  }
  68% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.1);
  }
  100% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
}

.hanar-pin-radial {
  position: absolute;
  left: 50%;
  bottom: 60px;
  width: 256px;
  height: 256px;
  transform: translate(-50%, 50%);
  border-radius: 999px;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  z-index: 6;
}

.hanar-business-map-pin--selected .hanar-pin-radial {
  opacity: 1;
  visibility: visible;
  animation: hanar-radial-ring-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.hanar-pin-radial__ring {
  position: absolute;
  left: 50%;
  bottom: 60px;
  width: 256px;
  height: 256px;
  transform: translate(-50%, 50%);
  border-radius: 999px;
  border: 1.5px solid rgba(255, 255, 255, 0.72);
  background: radial-gradient(
    circle at 50% 38%,
    rgba(255, 255, 255, 0.9) 0%,
    rgba(248, 250, 252, 0.8) 62%,
    rgba(241, 245, 249, 0.7) 100%
  );
  backdrop-filter: blur(20px) saturate(165%);
  -webkit-backdrop-filter: blur(20px) saturate(165%);
  box-shadow:
    0 24px 64px rgba(15, 23, 42, 0.2),
    0 6px 18px rgba(190, 24, 93, 0.1),
    inset 0 1px 1px rgba(255, 255, 255, 0.92),
    inset 0 -1px 12px rgba(15, 23, 42, 0.05);
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  z-index: 1;
  overflow: visible;
}

/* Rotating gradient arc around the outer rim */
.hanar-pin-radial__ring::before {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: 999px;
  padding: 2.5px;
  background: conic-gradient(
    from 0deg,
    rgba(219, 39, 119, 0.85) 0deg 68deg,
    rgba(139, 92, 246, 0.75) 68deg 128deg,
    rgba(13, 148, 136, 0.18) 128deg 210deg,
    rgba(219, 39, 119, 0.08) 210deg 360deg
  );
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
  opacity: 0;
}

.hanar-business-map-pin--premium .hanar-pin-radial__ring::before {
  background: conic-gradient(
    from 0deg,
    rgba(245, 158, 11, 0.92) 0deg 80deg,
    rgba(253, 224, 71, 0.85) 80deg 145deg,
    rgba(217, 119, 6, 0.18) 145deg 240deg,
    rgba(245, 158, 11, 0.08) 240deg 360deg
  );
}

/* Expanding sonar pulse on selection */
.hanar-pin-radial__ring::after {
  content: '';
  position: absolute;
  inset: -2px;
  border-radius: 999px;
  border: 2px solid rgba(219, 39, 119, 0.45);
  pointer-events: none;
  opacity: 0;
}

.hanar-business-map-pin--premium .hanar-pin-radial__ring::after {
  border-color: rgba(234, 179, 8, 0.55);
}

/* Subtle dashed inner orbit track */
.hanar-pin-radial__orbit {
  position: absolute;
  inset: 34px;
  border-radius: 999px;
  border: 1.5px dashed rgba(15, 23, 42, 0.16);
  pointer-events: none;
}

.hanar-business-map-pin--selected .hanar-pin-radial__ring {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  animation: hanar-radial-ring-in 0.34s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.hanar-business-map-pin--selected .hanar-pin-radial__ring::before {
  opacity: 1;
  animation: hanar-orbit-spin 8s linear infinite;
}

.hanar-business-map-pin--selected .hanar-pin-radial__ring::after {
  animation: hanar-sonar-ping 2.4s cubic-bezier(0.16, 1, 0.3, 1) 0.12s infinite;
}

.hanar-business-map-pin--selected .hanar-pin-radial__orbit {
  animation: hanar-orbit-spin-reverse 26s linear infinite;
}

@keyframes hanar-btn-squircle-in {
  0% {
    opacity: 0;
    transform: translate(calc(-50% + var(--from-x, 0px)), calc(-50% + var(--from-y, 0px))) scale(0.28) rotate(-14deg);
  }
  65% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.08) rotate(3deg);
  }
  100% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1) rotate(0deg);
  }
}

@keyframes hanar-btn-float {
  0%, 100% {
    margin-top: 0px;
  }
  50% {
    margin-top: -4px;
  }
}

@keyframes hanar-btn-shimmer {
  0%, 62% {
    transform: translateX(-140%) skewX(-22deg);
    opacity: 0;
  }
  70% {
    opacity: 0.7;
  }
  100% {
    transform: translateX(180%) skewX(-22deg);
    opacity: 0;
  }
}

@keyframes hanar-icon-compass {
  0%, 100% { transform: rotate(0deg); }
  25% { transform: rotate(-12deg); }
  55% { transform: rotate(10deg); }
  80% { transform: rotate(-4deg); }
}

@keyframes hanar-icon-ring {
  0%, 72%, 100% { transform: rotate(0deg); }
  76% { transform: rotate(-16deg); }
  80% { transform: rotate(14deg); }
  84% { transform: rotate(-12deg); }
  88% { transform: rotate(10deg); }
  92% { transform: rotate(-4deg); }
}

.hanar-pin-radial__btn {
  position: absolute;
  width: 64px;
  height: 58px;
  padding: 5px 4px 4px;
  border-radius: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  background: var(--btn-bg, #0f172a);
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  border: 1.5px solid rgba(255, 255, 255, 0.42);
  box-shadow:
    0 12px 26px var(--btn-glow-strong, rgba(15, 23, 42, 0.24)),
    0 4px 10px var(--btn-glow, rgba(15, 23, 42, 0.14)),
    inset 0 1px 1px rgba(255, 255, 255, 0.42);
  color: #ffffff;
  cursor: pointer;
  pointer-events: auto;
  text-decoration: none;
  font: 700 8.5px/1 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  letter-spacing: 0.015em;
  white-space: nowrap;
  overflow: hidden;
  transform: translate(-50%, -50%);
  transition:
    transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1),
    filter 0.22s ease,
    border-color 0.22s ease,
    box-shadow 0.24s ease;
  z-index: 2;
}

/* Sweeping diagonal glass sheen */
.hanar-pin-radial__btn::after {
  content: '';
  position: absolute;
  inset: -4px auto -4px 0;
  width: 36%;
  background: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.5) 50%,
    rgba(255, 255, 255, 0) 100%
  );
  pointer-events: none;
  opacity: 0;
}

.hanar-business-map-pin--selected .hanar-pin-radial__btn {
  animation:
    hanar-btn-squircle-in 0.44s cubic-bezier(0.22, 1.4, 0.36, 1) var(--btn-delay, 0.04s) both,
    hanar-btn-float 3.2s ease-in-out var(--float-delay, 0.6s) infinite;
}

.hanar-business-map-pin--selected .hanar-pin-radial__btn:not(.hanar-pin-radial__btn--disabled):not(.hanar-pin-radial__btn--close)::after {
  animation: hanar-btn-shimmer 4.2s ease-in-out var(--shimmer-delay, 0.9s) infinite;
}

.hanar-pin-radial__icon {
  width: 28px;
  height: 28px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.22);
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
  transition:
    transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1),
    background 0.22s ease;
}

.hanar-pin-radial__btn svg {
  width: 15px;
  height: 15px;
  display: block;
  transition: transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.hanar-pin-radial__label {
  display: block;
  max-width: 56px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #ffffff;
  text-shadow: 0 1px 2px rgba(15, 23, 42, 0.18);
}

.hanar-pin-radial__btn:not(.hanar-pin-radial__btn--disabled):hover {
  transform: translate(-50%, -50%) scale(1.12) translateY(-3px);
  filter: brightness(1.08) saturate(1.1);
  border-color: rgba(255, 255, 255, 0.85);
  box-shadow:
    0 18px 34px var(--btn-glow-strong, rgba(15, 23, 42, 0.3)),
    0 6px 14px rgba(15, 23, 42, 0.18),
    inset 0 1px 1px rgba(255, 255, 255, 0.55);
}

.hanar-pin-radial__btn:not(.hanar-pin-radial__btn--disabled):hover .hanar-pin-radial__icon {
  background: rgba(255, 255, 255, 0.32);
  transform: scale(1.08);
}

.hanar-pin-radial__btn:not(.hanar-pin-radial__btn--disabled):active {
  transform: translate(-50%, -50%) scale(0.92);
}

/* Directions — bottom-left */
.hanar-pin-radial__btn--directions {
  left: 78px;
  top: 210px;
  --from-x: 50px;
  --from-y: -82px;
  --btn-delay: 0.05s;
  --float-delay: 0.65s;
  --shimmer-delay: 0.9s;
  --btn-bg: linear-gradient(145deg, #2dd4bf 0%, #0d9488 55%, #0f766e 100%);
  --btn-glow: rgba(13, 148, 136, 0.28);
  --btn-glow-strong: rgba(13, 148, 136, 0.45);
}

.hanar-business-map-pin--selected .hanar-pin-radial__btn--directions svg {
  animation: hanar-icon-compass 3.4s ease-in-out 0.8s infinite;
}

.hanar-pin-radial__btn--directions:hover svg {
  transform: translate(1px, -1px) scale(1.12);
}

/* View profile — right */
.hanar-pin-radial__btn--profile {
  left: 222px;
  top: 120px;
  --from-x: -94px;
  --from-y: 8px;
  --btn-delay: 0.1s;
  --float-delay: 1.15s;
  --shimmer-delay: 1.5s;
  --btn-bg: linear-gradient(145deg, #fb7185 0%, #e11d48 55%, #be185d 100%);
  --btn-glow: rgba(190, 24, 93, 0.28);
  --btn-glow-strong: rgba(190, 24, 93, 0.45);
}

.hanar-pin-radial__btn--profile:hover svg {
  transform: scale(1.14);
}

/* Call — bottom-right */
.hanar-pin-radial__btn--call {
  left: 178px;
  top: 210px;
  --from-x: -50px;
  --from-y: -82px;
  --btn-delay: 0.15s;
  --float-delay: 1.65s;
  --shimmer-delay: 2.1s;
  --btn-bg: linear-gradient(145deg, #4ade80 0%, #16a34a 55%, #15803d 100%);
  --btn-glow: rgba(22, 163, 74, 0.28);
  --btn-glow-strong: rgba(22, 163, 74, 0.42);
}

.hanar-business-map-pin--selected .hanar-pin-radial__btn--call:not(.hanar-pin-radial__btn--disabled) svg {
  animation: hanar-icon-ring 3.8s ease-in-out 1.1s infinite;
}

.hanar-pin-radial__btn--disabled {
  background: linear-gradient(145deg, #e2e8f0 0%, #cbd5e1 100%);
  color: #64748b;
  border-color: rgba(255, 255, 255, 0.7);
  box-shadow: 0 4px 10px rgba(15, 23, 42, 0.1);
  cursor: not-allowed;
  pointer-events: none;
}

.hanar-pin-radial__btn--disabled .hanar-pin-radial__icon {
  background: rgba(100, 116, 139, 0.15);
  color: #64748b;
}

.hanar-pin-radial__btn--disabled .hanar-pin-radial__label {
  color: #64748b;
  text-shadow: none;
}

/* Close — left */
.hanar-pin-radial__btn--close {
  left: 30px;
  top: 120px;
  --from-x: 98px;
  --from-y: 8px;
  --btn-delay: 0.2s;
  --float-delay: 2.1s;
  width: 46px;
  height: 46px;
  padding: 0;
  gap: 0;
  border-radius: 999px;
  --btn-bg: linear-gradient(145deg, #475569 0%, #1e293b 65%, #0f172a 100%);
  --btn-glow: rgba(15, 23, 42, 0.18);
  --btn-glow-strong: rgba(15, 23, 42, 0.34);
}

.hanar-pin-radial__btn--close .hanar-pin-radial__icon {
  background: transparent;
  box-shadow: none;
}

.hanar-pin-radial__btn--close .hanar-pin-radial__label {
  display: none;
}

.hanar-pin-radial__btn--close:hover svg {
  transform: rotate(90deg) scale(1.1);
}

.hanar-pin-radial__btn--close svg {
  width: 16px;
  height: 16px;
}

@media (prefers-reduced-motion: reduce) {
  .hanar-business-map-pin--selected,
  .hanar-business-map-pin--selected .hanar-business-map-pin__logo-wrap,
  .hanar-business-map-pin--selected .hanar-business-map-pin__label-box,
  .hanar-business-map-pin--selected .hanar-pin-radial,
  .hanar-business-map-pin--selected .hanar-pin-radial__ring,
  .hanar-business-map-pin--selected .hanar-pin-radial__ring::before,
  .hanar-business-map-pin--selected .hanar-pin-radial__ring::after,
  .hanar-business-map-pin--selected .hanar-pin-radial__orbit,
  .hanar-business-map-pin--selected .hanar-pin-radial__btn,
  .hanar-business-map-pin--selected .hanar-pin-radial__btn::after,
  .hanar-business-map-pin--selected .hanar-pin-radial__btn svg {
    animation: none !important;
  }
}

.hanar-business-map-pin--selected .hanar-business-map-pin__card {
  position: relative;
  z-index: 2;
}

.hanar-business-map-pin--selected .hanar-business-map-pin__name {
  position: relative;
  z-index: 3;
  transform: none;
}

.hanar-user-map-pin {
  position: absolute;
  transform: translate(-50%, -100%);
  z-index: 50;
  pointer-events: none;
}

.hanar-user-map-pin__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.hanar-user-map-pin__label {
  margin: 0;
  padding: 2px 10px;
  border-radius: 999px;
  background: #2563eb;
  color: #fff;
  border: 2px solid #fff;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.2);
  font: 700 11px/1.25 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  white-space: nowrap;
}

.hanar-user-map-pin__avatar-wrap {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  overflow: hidden;
  border: 3px solid #2563eb;
  box-shadow: 0 4px 14px rgba(37, 99, 235, 0.35);
  background: #f1f5f9;
}

.hanar-user-map-pin__avatar-wrap img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.4;
  transition: opacity 0.2s ease;
}

.hanar-user-map-pin__avatar-wrap img.hanar-user-map-pin__avatar--ready {
  opacity: 1;
}

.hanar-user-map-pin__tail {
  display: block;
  width: 0;
  height: 0;
  margin-top: -2px;
  border-left: 7px solid transparent;
  border-right: 7px solid transparent;
  border-top: 10px solid #2563eb;
  filter: drop-shadow(0 2px 2px rgba(15, 23, 42, 0.18));
}

/* Hide Google Maps logo / terms / Street View inside Hanar map surfaces. */
.hanar-businesses-map-surface .gm-style-cc,
.hanar-business-embed-map-surface .gm-style-cc,
.hanar-businesses-map-surface .gm-style-mtc,
.hanar-business-embed-map-surface .gm-style-mtc,
.hanar-businesses-map-surface a[href*="google.com/maps"]:not(.hanar-pin-radial__btn),
.hanar-business-embed-map-surface a[href*="google.com/maps"],
.hanar-businesses-map-surface a[href*="google.com"]:not(.hanar-pin-radial__btn),
.hanar-business-embed-map-surface a[href*="google.com"],
.hanar-businesses-map-surface a[href*="terms"],
.hanar-business-embed-map-surface a[href*="terms"],
.hanar-businesses-map-surface img[alt="Google"],
.hanar-business-embed-map-surface img[alt="Google"],
.hanar-business-embed-map-surface .gm-style > div > a,
.hanar-business-embed-map-surface .gm-style > div > div > a {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}

/* Hide rotate / Street View pegman / directions controls. */
.hanar-businesses-map-surface .gm-compass,
.hanar-business-embed-map-surface .gm-compass,
.hanar-businesses-map-surface .gm-svpc,
.hanar-business-embed-map-surface .gm-svpc,
.hanar-businesses-map-surface button[aria-label*="Rotate"],
.hanar-business-embed-map-surface button[aria-label*="Rotate"],
.hanar-businesses-map-surface button[aria-label*="rotate"],
.hanar-business-embed-map-surface button[aria-label*="rotate"],
.hanar-businesses-map-surface button[aria-label*="Directions"],
.hanar-business-embed-map-surface button[aria-label*="Directions"],
.hanar-businesses-map-surface button[aria-label*="directions"],
.hanar-business-embed-map-surface button[aria-label*="directions"],
.hanar-businesses-map-surface button[aria-label*="Street View"],
.hanar-business-embed-map-surface button[aria-label*="Street View"],
.hanar-businesses-map-surface button[title*="Rotate"],
.hanar-business-embed-map-surface button[title*="Rotate"],
.hanar-businesses-map-surface button[title*="Directions"],
.hanar-business-embed-map-surface button[title*="Directions"],
.hanar-businesses-map-surface button[title*="Street View"],
.hanar-business-embed-map-surface button[title*="Street View"] {
  display: none !important;
}

/* Business profile embed: hide zoom and remaining bundled Google controls. */
.hanar-business-embed-map-surface .gm-bundled-control,
.hanar-business-embed-map-surface .gmnoprint,
.hanar-business-embed-map-surface .gm-fullscreen-control,
.hanar-business-embed-map-surface .gm-style-moc {
  display: none !important;
}
`;

/** Applied to business slug / profile embedded maps (minimal Google chrome). */
export const BUSINESS_EMBED_MAP_SURFACE_CLASS = 'hanar-business-embed-map-surface';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function ensureBusinessMapPinStyles() {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(BUSINESS_MAP_PIN_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = BUSINESS_MAP_PIN_STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = BUSINESS_MAP_PIN_CSS;
}
