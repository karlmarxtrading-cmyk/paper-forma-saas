<!doctype html>
<html lang="{{ $locale }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{{ __('homepage.seo.title') }}</title>
    <meta name="description" content="{{ __('homepage.seo.description') }}">
    <meta property="og:type" content="website">
    <meta property="og:title" content="{{ __('homepage.seo.title') }}">
    <meta property="og:description" content="{{ __('homepage.seo.description') }}">
    <meta property="og:locale" content="{{ __('homepage.seo.locale') }}">
    <meta property="og:image" content="{{ url('/portal/homepage/v1/result-document.jpg') }}">
    <meta property="og:image:alt" content="{{ __('homepage.seo.imageAlt') }}">
    <meta name="twitter:card" content="summary_large_image">
    @if (app()->isProduction())
        <link rel="canonical" href="{{ route($locale === 'id' ? 'home' : 'home.en') }}">
        <link rel="alternate" hreflang="en" href="{{ route('home.en') }}">
        <link rel="alternate" hreflang="id" href="{{ route('home') }}">
        <link rel="alternate" hreflang="x-default" href="{{ route('home') }}">
    @else
        <meta name="robots" content="noindex,nofollow">
    @endif
    <link rel="icon" href="/portal/favicon.svg" type="image/svg+xml">
    <link rel="preload" href="/portal/homepage/v1/fonts/inter-bold.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/portal/homepage/v1/homepage-4f3c99d44b397505.css">
<link rel="stylesheet" href="/portal/reading.css">

<script defer src="/portal/theme.js"></script>
    <script defer src="/portal/homepage/v1/homepage.js"></script>
<script defer src="/portal/interaction-guard-v2.js"></script></head>
<body>
<a class="skip-link" href="#main">{{ __('homepage.a11y.skip') }}</a>


<header class="site-header">
<div class="nav-shell">
<a class="brand" href="#top"><svg class="brand-mark" width="32" height="34" viewBox="0 0 32 34" fill="none" aria-hidden="true"><path d="M5 2h16l7 7v23H5V2Z" fill="currentColor"></path><path d="M21 2v8h7" stroke="#f7f7f2" stroke-width="1.8"></path><path d="M12 25V13h5.5c5 0 5 7 0 7H12" stroke="#f7f7f2" stroke-width="2.5"></path></svg><span>PaperForma</span></a>
<nav aria-label="{{ __('homepage.a11y.navigation') }}">
<a href="#examples">{{ __('homepage.nav.examples') }}</a>
<a href="#workflow">{{ __('homepage.nav.workflow') }}</a>
<a href="/premium?lang={{ $locale }}">Premium</a>
<a href="#studio">{{ __('homepage.studio.label') }}</a></nav>
<div class="header-actions">
@include('paperforma.theme')
<div class="locale-switch" role="group" aria-label="{{ __('homepage.a11y.language') }}">
<a lang="id" aria-label="Bahasa Indonesia" href="/" hreflang="id" aria-current="{{ $locale === 'id' ? 'page' : 'false' }}">ID</a>
<a lang="en" aria-label="English" href="/en" hreflang="en" aria-current="{{ $locale === 'en' ? 'page' : 'false' }}">EN</a>
</div>
<a class="header-account" href="{{ route('login', ['lang' => $locale], false) }}">{{ __('account.sign_in') }}</a>
@if (\Laravel\Fortify\Features::enabled(\Laravel\Fortify\Features::registration()))

@endif
<a class="header-register" href="{{ route('register', ['lang' => $locale], false) }}">{{ __('homepage.write') }}</a>
</div>
</div></header>


@yield('content')
<footer class="site-footer section-shell">
<div class="footer-top">
<a class="brand" href="#top"><svg class="brand-mark" width="32" height="34" viewBox="0 0 32 34" fill="none" aria-hidden="true"><path d="M5 2h16l7 7v23H5V2Z" fill="currentColor"></path><path d="M21 2v8h7" stroke="#f7f7f2" stroke-width="1.8"></path><path d="M12 25V13h5.5c5 0 5 7 0 7H12" stroke="#f7f7f2" stroke-width="2.5"></path></svg><span>PaperForma</span></a>
<nav aria-label="{{ __('homepage.a11y.footer') }}">
<a href="#examples">{{ __('homepage.nav.examples') }}</a>
<a href="#faq">{{ __('homepage.nav.faq') }}</a>
<a href="/support?lang={{ $locale }}">{{ __('homepage.action.support') }}</a></nav>
</div></footer>


<dialog id="image-dialog" aria-label="{{ __('homepage.a11y.imageDialog') }}"><form method="dialog"><button class="dialog-close" aria-label="{{ __('homepage.a11y.close') }}"><span aria-hidden="true">×</span></button></form>
<img id="dialog-image" alt="">
<p class="fine-print">{{ __('homepage.dialog.caption') }}</p></dialog>



</body>
</html>
