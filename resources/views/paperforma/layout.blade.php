<!doctype html>
<html lang="{{ app()->getLocale() }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>@yield('title') · PaperForma</title>
    <link rel="stylesheet" href="/portal/portal.css">
    <link rel="stylesheet" href="/portal/reading.css">
    
    <link rel="stylesheet" href="/portal/business.css">
    <script defer src="/portal/theme.js"></script>
    <script defer src="/portal/session-change.js"></script>
</head>
<body class="business {{ request()->is('admin', 'admin/*') ? 'staff' : 'customer' }}">
<header>
    <a href="{{ route(app()->getLocale() === 'en' ? 'home.en' : 'home') }}">PaperForma</a>
    <nav aria-label="{{ __('homepage.a11y.navigation') }}">
        @include('paperforma.theme')
        @php($otherLocale = app()->getLocale() === 'id' ? 'en' : 'id')
        <a href="{{ request()->fullUrlWithQuery(['lang' => $otherLocale]) }}" hreflang="{{ $otherLocale }}"
           aria-label="{{ $otherLocale === 'en' ? 'English' : 'Bahasa Indonesia' }}">{{ strtoupper($otherLocale) }}</a>
        <a href="/support">{{ __('Bantuan') }}</a>
        @auth
            <a href="/account">{{ __('Akun') }}</a>
            <a href="{{ route('pf.premium') }}">Premium</a>
            @if(app(\App\Services\PaymentReviewAuthorization::class)->canEnterAdmin(auth()->user()))
                <a href="{{ route('filament.staff.dashboard') }}">Admin</a>
            @endif
            <form method="post" action="/logout">@csrf<button>{{ __('Keluar') }}</button></form>
        @else
            <a href="/login">{{ __('Masuk') }}</a>
        @endauth
    </nav>
</header>
@if(request()->is('admin', 'admin/*'))
<div class="panel-grid">@include('paperforma.admin-nav')
@endif
<main id="content">
    @if ($errors->any())<aside role="alert">{{ $errors->first() }}</aside>@endif
    @yield('content')
</main>
@if(request()->is('admin', 'admin/*'))</div>@endif
<footer>
    <p>{{ __('Bantuan pembayaran') }}</p>
    <a href="https://wa.me/628978197222">Mursofi · +62 897-8197-222</a> ·
    <a href="https://wa.me/64223079076">Malvin · +64 22 307 9076</a>
</footer>
</body>
</html>
