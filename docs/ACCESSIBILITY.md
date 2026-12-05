# Application Shell Accessibility Notes

This document records the shared-shell accessibility styles currently provided by `src/index.css`. It describes the scope of those styles; it is not a claim that every feature or screen has completed an accessibility audit.

## Keyboard focus visibility

Visible focus outlines are provided for supported buttons in the shared navigation and header areas when reached with keyboard navigation (`:focus-visible`). The outline uses a high-contrast treatment so the focused control is easier to locate.

## Reduced motion

When the operating system or browser requests reduced motion through `prefers-reduced-motion: reduce`, the stylesheet minimizes animation and transition durations and disables smooth scrolling.

## Forced-colors mode

A `forced-colors: active` rule provides a system-color focus outline so keyboard focus remains visible when the platform enforces a high-contrast color palette.

## Quick manual checks

1. Use Tab and Shift+Tab to move through the shared header and navigation; confirm the focused button is visibly outlined.
2. Enable the operating system's reduced-motion preference and confirm shell transitions are minimized.
3. Where available, enable Windows High Contrast / forced-colors mode and confirm keyboard focus remains visible.

## Scope and limitations

- These styles are limited to shared-shell controls covered by the selectors in `src/index.css`.
- They do not replace semantic HTML, accessible names, correct focus order, dialog focus management, screen-reader testing, or a full page-by-page accessibility review.
- No transaction, entry, reconciliation, or domain-specific workflow behavior is changed by this documentation.
