# Shared frontend code

Only code reused by multiple frontend features lives here. api/ owns the request boundary and route names; csv/ owns common response types, errors and public limits; downloads/ saves files; branding/ renders the app/product marks and backgrounds; ui/ holds reusable controls and motion; feedback/ handles toasts/haptics; observability/ initializes browser diagnostics.

This is local frontend code. Nothing imports backend source or server secrets.
