# Restore original application shell

This change restores the pre-retail visual language at the application-shell level: compact left navigation, restrained header, compact typography, flat bordered surfaces, original light/dark design tokens, and responsive navigation.

The legacy operational modules are intentionally not mounted. This restores the visual framework without reactivating wagering-specific workflows. The workspace content remains a neutral status panel until a safe product direction is approved.

The shell does not read, write, migrate, or delete localStorage. Existing records and backups remain untouched.

Verification is provided by the browser smoke test for shell rendering, navigation, theme toggle, absence of transaction controls, and storage preservation.
