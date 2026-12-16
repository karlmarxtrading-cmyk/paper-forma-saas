<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />

<title>
    {{ filled($title ?? null) ? $title.' - '.config('app.name', 'Laravel') : config('app.name', 'Laravel') }}
</title>

<link rel="icon" href="/portal/favicon.ico" sizes="any">
<link rel="icon" href="/portal/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/portal/apple-touch-icon.png">

@fonts

@vite(['resources/css/app.css', 'resources/js/app.js'])
<link rel="stylesheet" href="/portal/auth-reading.css">
<script defer src="/portal/theme.js"></script>
<script defer src="/portal/session-change.js"></script>

@fluxAppearance(['nonce' => \Illuminate\Support\Facades\Vite::cspNonce()])
