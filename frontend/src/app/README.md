# Application shell

main.tsx loads fonts and global styles, initializes diagnostics/motion and mounts the session provider. App.tsx selects pages and renders shared navigation. router.ts manages browser navigation and unsaved-work guards. env.d.ts supplies browser module declarations.

styles/ owns the global theme, app shell and styles reused by several working pages. Their existing load order is preserved to keep the cascade unchanged. Feature-specific checker and landing styles live with those features. The entry URL in index.html is /src/app/main.tsx.
