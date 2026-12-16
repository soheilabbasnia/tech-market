# TechMarket UI/UX Design System

> **Attribution:** Inspired by layout, responsive, and accessibility standards in [`nextlevelbuilder/ui-ux-pro-max-skill`](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill).

## Visual Identity (Swiss / Linear-Inspired Dark + Cobalt)

- **Surfaces:**
  - `--bg-canvas`: `#090B10`
  - `--bg-surface`: `#10141D`
  - `--bg-elevated`: `#161C28`
  - `--border-subtle`: `#232B3B`
- **Brand & Accents:**
  - `--accent-cobalt`: `#2563EB` (hover: `#3B82F6`)
  - `--status-success`: `#10B981`
  - `--status-warning`: `#F59E0B`
  - `--status-danger`: `#EF4444`
- **Geometry:** Low-radius crisp corners (`2px`–`4px`) across buttons, inputs, cards, and badges.
- **Typography & Localization:**
  - RTL (`dir="rtl"`, `lang="fa"`) with `Vazirmatn` / `system-ui` fallback and `JetBrains Mono` / `monospace` for technical IDs, codes, and hashes.
  - **Persian Numerals (`۰-۹`):** Display Persian numerals for UI counts, prices, percentages, and localized dates, while keeping technical codes (`TM-XXXXXX`), Telegram IDs, and tokens in readable Latin/monospace.

## Responsive & Navigation Rules

- **Desktop (`>= 768px`):** Fixed right-hand RTL sidebar (`240px`) + fluid main content area.
- **Mobile (`< 768px`):** Collapsible **hamburger menu** (`aria-expanded`, `aria-controls`, backdrop overlay, Escape-key close) toggling the navigation drawer.
- **Touch & Accessibility:** Minimum `40px`–`44px` tap targets, visible `:focus-visible` outlines, and `prefers-reduced-motion` support.
