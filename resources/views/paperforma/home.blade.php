@extends('paperforma.home-layout')

@section('content')
<main id="main" tabindex="-1">
<section class="hero section-shell" id="top">
<div class="hero-heading">
<p class="eyebrow">{{ __('homepage.eyebrow') }}</p>
<h1>
<span>{{ __('homepage.hero.titleOne') }}</span><span class="title-last">{{ __('homepage.hero.titleTwo') }}</span>
</h1>
<p class="hero-description">{{ __('homepage.hero.description') }}</p>
<div class="hero-actions">
@include('paperforma.home.cta')<a class="text-link" href="#workflow"><span>{{ __('homepage.hero.secondary') }}</span><span aria-hidden="true">↓</span></a>
</div>
<p class="hero-note">{{ __('homepage.hero.note') }}</p>
</div>
</section>
<section class="examples section-shell" id="examples" aria-labelledby="proof-title">
<div class="section-intro proof-intro">
<div>
<h2 id="proof-title">{{ __('homepage.proof.title') }}</h2>
<p>{{ __('homepage.proof.description') }}</p>
</div>
</div>
<div class="comparison-grid">
<figure class="capture source-capture"><figcaption><span class="eyebrow">{{ __('homepage.proof.before') }}</span>
<h3>{{ __('homepage.proof.sourceTitle') }}</h3></figcaption>
<div class="media-surface is-loaded">
 <a class="media-trigger" data-open-image="source" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.proof.sourceAlt') }}" href="/portal/homepage/v1/source-markdown.jpg">
 <img src="/portal/homepage/v1/source-markdown.jpg" alt="{{ __('homepage.proof.sourceAlt') }}" width="408" height="779" loading="eager" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
</figure>
<figure class="capture result-capture"><figcaption><span class="eyebrow">{{ __('homepage.proof.after') }}</span>
<h3>{{ __('homepage.proof.resultTitle') }}</h3></figcaption>
<div class="media-surface is-loaded">
 <a class="media-trigger" data-open-image="result" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.proof.resultAlt') }}" href="/portal/homepage/v1/result-document.jpg">
 <img src="/portal/homepage/v1/result-document.jpg" alt="{{ __('homepage.proof.resultAlt') }}" width="626" height="779" loading="eager" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
</figure>
</div>
<div class="proof-footer">
<p class="fine-print">{{ __('homepage.proof.caption') }}</p>
<div class="sample-actions">
<a href="/portal/homepage/v1/demo-export.html" class="text-link" target="_blank" rel="noopener"><span>{{ __('homepage.proof.sample') }}</span><span aria-hidden="true">↗</span></a>
<a href="/portal/homepage/v1/demo-fungsi-linear.md" class="text-link" download><span>{{ __('homepage.proof.sourceLabel') }}</span><span aria-hidden="true">↓</span></a>
<a href="/portal/homepage/v1/demo-fungsi-linear.pfproj" class="text-link" download><span>{{ __('homepage.proof.projectLabel') }}</span><span aria-hidden="true">↓</span></a>
<a href="/portal/examples/rc15.pdf" target="_blank" rel="noopener" class="text-link">{{ __('homepage.samples.pdf') }}</a>
<a href="/portal/homepage/v1/demo-book.html" target="_blank" rel="noopener" class="text-link">{{ __('homepage.samples.book') }}</a>
<a href="/portal/homepage/v1/paperforma-html-examples.zip" class="text-link" download>{{ __('homepage.samples.originalHtml') }}</a>
</div>
</div>
</section>
<section class="section-shell use-section">
<div class="section-intro">
<div>
<p class="eyebrow">{{ __('homepage.work.eyebrow') }}</p>
<h2 class="linebreak">{{ __('homepage.work.title') }}</h2>
</div>
<p class="section-description">{{ __('homepage.work.description') }}</p>
</div>
<div class="use-grid">
<article class="use-card">
<h3>{{ __('homepage.work.items.0.title') }}</h3>
<p>{{ __('homepage.work.items.0.text') }}</p>
</article>
<article class="use-card">
<h3>{{ __('homepage.work.items.1.title') }}</h3>
<p>{{ __('homepage.work.items.1.text') }}</p>
</article>
<article class="use-card">
<h3>{{ __('homepage.work.items.2.title') }}</h3>
<p>{{ __('homepage.work.items.2.text') }}</p>
</article>
</div>
</section>
<section class="section-shell formats-section" aria-labelledby="format-heading">
<h2 id="format-heading">{{ __('homepage.formats.title') }}</h2>
<div class="action-gallery">
<figure class="capture"><figcaption><h3>{{ __('homepage.formats.names.0') }}</h3></figcaption>
  <div class="media-surface is-loaded"><a class="media-trigger" data-open-image href="/portal/homepage/v1/pages-preview.jpg" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.formats.alts.0') }}">
    <img src="/portal/homepage/v1/pages-preview.jpg" width="1363" height="936" alt="{{ __('homepage.formats.alts.0') }}" loading="lazy" decoding="async">
    <span class="zoom-symbol" aria-hidden="true">↗</span></a></div></figure>
<figure class="capture"><figcaption><h3>{{ __('homepage.formats.names.1') }}</h3></figcaption>
  <div class="media-surface is-loaded"><a class="media-trigger" data-open-image href="/portal/homepage/v1/format-report.jpg" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.formats.alts.1') }}">
    <img src="/portal/homepage/v1/format-report.jpg" width="1363" height="936" alt="{{ __('homepage.formats.alts.1') }}" loading="lazy" decoding="async">
    <span class="zoom-symbol" aria-hidden="true">↗</span></a></div></figure>
<figure class="capture"><figcaption><h3>{{ __('homepage.formats.names.2') }}</h3></figcaption>
  <div class="media-surface is-loaded"><a class="media-trigger" data-open-image href="/portal/homepage/v1/format-book.jpg" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.formats.alts.2') }}">
    <img src="/portal/homepage/v1/format-book.jpg" width="1363" height="936" alt="{{ __('homepage.formats.alts.2') }}" loading="lazy" decoding="async">
    <span class="zoom-symbol" aria-hidden="true">↗</span></a></div></figure>
</div><p class="sample-actions"><a class="text-link" href="/portal/homepage/v1/demo-named-book.pfproj" download>{{ __('homepage.formats.project') }}</a></p>
</section>
<section class="workspace-section section-shell">
<div class="workspace-header">
<p class="eyebrow">{{ __('homepage.workspace.label') }}</p>
<h2>{{ __('homepage.workspace.title') }}</h2>
<p>{{ __('homepage.workspace.description') }}</p>
</div>
<figure class="workspace-capture">
<div class="media-surface is-loaded wide">
 <a class="media-trigger" data-open-image="workspace" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.workspace.alt') }}" href="/portal/homepage/v1/editor-workspace.jpg">
 <img src="/portal/homepage/v1/editor-workspace.jpg" alt="{{ __('homepage.workspace.alt') }}" width="1363" height="936" loading="lazy" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
<figcaption class="fine-print">{{ __('homepage.workspace.caption') }}</figcaption>
</figure>
</section>
<section class="section-shell workflow-section" id="workflow">
<div class="section-intro">
<div>
<p class="eyebrow">{{ __('homepage.workflow.eyebrow') }}</p>
<h2>{{ __('homepage.workflow.title') }}</h2>
</div>
</div>
<div class="steps">
<article class="step"><span class="step-number">01</span>
<h3>{{ __('homepage.workflow.steps.0.title') }}</h3>
<p>{{ __('homepage.workflow.steps.0.text') }}</p>
</article>
<article class="step"><span class="step-number">02</span>
<h3>{{ __('homepage.workflow.steps.1.title') }}</h3>
<p>{{ __('homepage.workflow.steps.1.text') }}</p>
</article>
<article class="step"><span class="step-number">03</span>
<h3>{{ __('homepage.workflow.steps.2.title') }}</h3>
<p>{{ __('homepage.workflow.steps.2.text') }}</p>
</article>
</div>
<div class="action-gallery">
<figure class="capture"><figcaption>
<h3>{{ __('homepage.workflow.gallery.0.title') }}</h3></figcaption>
<div class="media-surface is-loaded">
 <a class="media-trigger" data-open-image="pages" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.workflow.gallery.0.alt') }}" href="/portal/homepage/v1/pages-preview.jpg">
 <img src="/portal/homepage/v1/pages-preview.jpg" alt="{{ __('homepage.workflow.gallery.0.alt') }}" width="1363" height="936" loading="lazy" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
</figure>
<figure class="capture"><figcaption>
<h3>{{ __('homepage.workflow.gallery.1.title') }}</h3></figcaption>
<div class="media-surface is-loaded">
 <a class="media-trigger" data-open-image="export" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.workflow.gallery.1.alt') }}" href="/portal/homepage/v1/export-options.jpg">
 <img src="/portal/homepage/v1/export-options.jpg" alt="{{ __('homepage.workflow.gallery.1.alt') }}" width="1363" height="936" loading="lazy" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
</figure>
<figure class="capture"><figcaption>
<h3>{{ __('homepage.workflow.gallery.2.title') }}</h3></figcaption>
<div class="media-surface is-loaded">
 <a class="media-trigger" data-open-image="reopened" aria-label="{{ __('homepage.a11y.openImage') }} · {{ __('homepage.workflow.gallery.2.alt') }}" href="/portal/homepage/v1/project-reopened.jpg">
 <img src="/portal/homepage/v1/project-reopened.jpg" alt="{{ __('homepage.workflow.gallery.2.alt') }}" width="1363" height="936" loading="lazy" decoding="async">
 <span class="zoom-symbol" aria-hidden="true">↗</span></a>
 
 </div>
</figure>
</div>
</section>
<section class="feature-band">
<div class="section-shell feature-layout">
<div>
<p class="eyebrow">{{ __('homepage.features.eyebrow') }}</p>
<h2 class="linebreak">{{ __('homepage.features.title') }}</h2>
</div>
<div class="feature-grid">
<article class="feature"><svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h24v20H4zM4 13h24M12 6v20M21 6v20"></path></svg>
<h3>{{ __('homepage.features.items.0.title') }}</h3>
<p>{{ __('homepage.features.items.0.text') }}</p>
</article>
<article class="feature"><svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h22M5 25h22M14 7l-7 9 7 9M23 11v10M19 16h8"></path></svg>
<h3>{{ __('homepage.features.items.1.title') }}</h3>
<p>{{ __('homepage.features.items.1.text') }}</p>
</article>
<article class="feature"><svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m11 9-8 7 8 7m10-14 8 7-8 7M19 5l-6 22"></path></svg>
<h3>{{ __('homepage.features.items.2.title') }}</h3>
<p>{{ __('homepage.features.items.2.text') }}</p>
</article>
<article class="feature"><svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h17l5 5v19H5zM10 4v8h11V4M10 28V18h12v10"></path></svg>
<h3>{{ __('homepage.features.items.3.title') }}</h3>
<p>{{ __('homepage.features.items.3.text') }}</p>
</article>
</div>
</div>
</section>
<section class="section-shell film-section" id="demo">
<div class="section-intro">
<div>
<p class="eyebrow">{{ __('homepage.film.eyebrow') }}</p>
<h2 class="linebreak">{{ __('homepage.film.title') }}</h2>
</div>
<p class="section-description">{{ __('homepage.film.description') }}</p>
</div>
<p class="video-duration">{{ __('homepage.film.duration') }}</p>
<div class="film-frame">
<video id="product-video" controls playsinline preload="none" aria-label="{{ __('homepage.a11y.video') }}" data-poster="/portal/homepage/v1/demo-poster.jpg" width="1280" height="720">
<source src="/portal/homepage/v1/demo-workflow.mp4" type="video/mp4">
<track kind="captions" srclang="id" label="Bahasa Indonesia" src="/portal/homepage/v1/demo-workflow.id.vtt" @if ($locale === 'id') default @endif>
<track kind="captions" srclang="en" label="English" src="/portal/homepage/v1/demo-workflow.en.vtt" @if ($locale === 'en') default @endif></video>
</div>
<p class="fine-print">{{ __('homepage.film.caption') }}</p>
<details class="transcript">
<summary>{{ __('homepage.film.transcriptTitle') }}</summary><p>{{ __('homepage.film.transcript') }}</p></details>
<div class="mini-film-grid">
<article class="mini-film">
<h3>{{ __('homepage.film.extras.0.title') }}</h3>
<p class="video-duration">{{ __('homepage.film.extras.0.duration') }}</p>
<div class="film-frame">
<video controls playsinline preload="none" aria-label="{{ __('homepage.film.extras.0.aria') }}" data-poster="/portal/homepage/v1/formats-poster.jpg" width="1280" height="720">
<source src="/portal/homepage/v1/demo-formats.mp4" type="video/mp4">
<track kind="captions" srclang="id" label="Bahasa Indonesia" src="/portal/homepage/v1/demo-formats.id.vtt" @if ($locale === 'id') default @endif>
<track kind="captions" srclang="en" label="English" src="/portal/homepage/v1/demo-formats.en.vtt" @if ($locale === 'en') default @endif></video>
</div>
<p class="fine-print">{{ __('homepage.film.extras.0.caption') }}</p>
<details class="transcript">
<summary>{{ __('homepage.film.extras.0.summary') }}</summary><p>{{ __('homepage.film.extras.0.transcript') }}</p></details>
</article>
<article class="mini-film">
<h3>{{ __('homepage.film.extras.1.title') }}</h3>
<p class="video-duration">{{ __('homepage.film.extras.1.duration') }}</p>
<div class="film-frame">
<video controls playsinline preload="none" aria-label="{{ __('homepage.film.extras.1.aria') }}" data-poster="/portal/homepage/v1/print-poster.jpg" width="1280" height="720">
<source src="/portal/homepage/v1/demo-print.mp4" type="video/mp4">
<track kind="captions" srclang="id" label="Bahasa Indonesia" src="/portal/homepage/v1/demo-print.id.vtt" @if ($locale === 'id') default @endif>
<track kind="captions" srclang="en" label="English" src="/portal/homepage/v1/demo-print.en.vtt" @if ($locale === 'en') default @endif></video>
</div>
<p class="fine-print">{{ __('homepage.film.extras.1.caption') }}</p>
<details class="transcript">
<summary>{{ __('homepage.film.extras.1.summary') }}</summary><p>{{ __('homepage.film.extras.1.transcript') }}</p></details>
</article>
</div>
</section>
<section class="section-shell care-section">
<div class="care-copy">
<p class="eyebrow">{{ __('homepage.care.eyebrow') }}</p>
<h2 class="linebreak">{{ __('homepage.care.title') }}</h2>
<p>{{ __('homepage.care.text') }}</p>
<a class="text-link" href="#storage" data-open-details="storage"><span>{{ __('homepage.care.link') }}</span><span aria-hidden="true">↗</span></a>
</div>
<div class="care-note">
<span class="file-symbol" aria-hidden="true">.pfproj</span><span class="file-line" aria-hidden="true"></span><p>{{ __('homepage.features.items.3.text') }}</p>
</div>
</section>
<section class="premium-section" id="studio">
<div class="section-shell premium-grid">
<div class="premium-intro">
<p class="eyebrow">{{ __('homepage.studio.eyebrow') }}</p>
<h2 class="linebreak">{{ __('homepage.studio.title') }}</h2>
<p>{{ __('homepage.studio.description') }}</p><p><strong>Premium · Rp200.000 / NZD 20 · 370 {{ __('hari') }}</strong></p><p><a href="/support?lang={{ $locale }}">{{ __('Bantuan pembayaran') }}</a></p>

</div>
<article class="price-card">
<div class="price-heading">
<span>PaperForma Studio</span>
</div>
<ul class="plan-list">
<li>
<span aria-hidden="true">✓</span><span>{{ __('homepage.studio.details.0') }}</span>
</li>
<li>
<span aria-hidden="true">✓</span><span>{{ __('homepage.studio.details.1') }}</span>
</li>
<li>
<span aria-hidden="true">✓</span><span>{{ __('homepage.studio.details.2') }}</span>
</li>
</ul>
<p class="price-note">{{ __('homepage.studio.backup') }}</p>
<a class="button button-full" href="{{ route('register', ['lang' => $locale], false) }}"><span>{{ __('homepage.write') }}</span><span aria-hidden="true">↓</span></a>
</article>
</div>
<div class="section-shell">
<details class="activation-details" id="access-notes">
<summary>{{ __('homepage.studio.termsTitle') }}</summary><p>{{ __('homepage.studio.termsBody') }}</p></details>
</div>
</section>
<section class="section-shell faq-section" id="faq">
<div>
<p class="eyebrow">{{ __('homepage.faq.eyebrow') }}</p>
<h2>{{ __('homepage.faq.title') }}</h2>
</div>
<div class="faq-list">
<details class="faq-item">
<summary><span>{{ __('homepage.faq.items.0.q') }}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>{{ __('homepage.faq.items.0.a') }}</p></details>
<details class="faq-item" id="storage">
<summary><span>{{ __('homepage.faq.items.1.q') }}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>{{ __('homepage.faq.items.1.a') }}</p></details>
<details class="faq-item">
<summary><span>{{ __('homepage.faq.items.2.q') }}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>{{ __('homepage.faq.items.2.a') }}</p></details>
<details class="faq-item">
<summary><span>{{ __('homepage.faq.items.3.q') }}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>{{ __('homepage.faq.items.3.a') }}</p></details>
<details class="faq-item">
<summary><span>{{ __('homepage.faq.items.4.q') }}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>{{ __('homepage.faq.items.4.a') }}</p></details>
</div>
</section>
<section class="closing-section">
<div class="section-shell">
<div class="closing-top"><svg class="brand-mark" width="32" height="34" viewBox="0 0 32 34" fill="none" aria-hidden="true"><path d="M5 2h16l7 7v23H5V2Z" fill="currentColor"></path><path d="M21 2v8h7" stroke="#f7f7f2" stroke-width="1.8"></path><path d="M12 25V13h5.5c5 0 5 7 0 7H12" stroke="#f7f7f2" stroke-width="2.5"></path></svg>
</div>
<h2 class="linebreak">{{ __('homepage.closing.title') }}</h2>
<p>{{ __('homepage.closing.description') }}</p>
@include('paperforma.home.cta', ['variant' => 'button-light'])
</div>
</section>
</main>


@endsection
